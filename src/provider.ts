import * as vscode from 'vscode';
import { createOpenAICompatible } from '@ai-sdk/openai-compatible';
import { createAnthropic } from '@ai-sdk/anthropic';
import { streamText } from 'ai';

interface ProviderConfig {
    name: string;
    id: string;
    baseUrl: string;
    providerType?: 'openai' | 'anthropic';
    requiresApiKey?: boolean;
    modelName?: string;
}

interface OpenAIModel {
    id: string;
    object: string;
    created: number;
    owned_by: string;
}

interface OpenAIModelsResponse {
    data: OpenAIModel[];
}

export class DynamicChatProvider implements vscode.LanguageModelChatProvider {
    private readonly _onDidChangeLanguageModelChatInformation = new vscode.EventEmitter<void>();
    readonly onDidChangeLanguageModelChatInformation = this._onDidChangeLanguageModelChatInformation.event;

    private modelCache: Map<string, OpenAIModel[]> = new Map();

    constructor(private readonly context: vscode.ExtensionContext) {
        // Listen for configuration changes
        context.subscriptions.push(
            vscode.workspace.onDidChangeConfiguration(e => {
                if (e.affectsConfiguration('modelBridge')) {
                    this.modelCache.clear();
                    this._onDidChangeLanguageModelChatInformation.fire();
                }
            })
        );
    }

    async provideLanguageModelChatInformation(options: vscode.PrepareLanguageModelChatModelOptions, token: vscode.CancellationToken): Promise<vscode.LanguageModelChatInformation[]> {
        const config = vscode.workspace.getConfiguration('modelBridge');
        const providers = config.get<ProviderConfig[]>('providers') || [];

        const allModels: vscode.LanguageModelChatInformation[] = [];

        for (const provider of providers) {
            try {
                let models: OpenAIModel[] = [];

                // Check cache
                if (this.modelCache.has(provider.id)) {
                    models = this.modelCache.get(provider.id)!;
                } else {
                    // Fetch models from the provider
                    models = await this.fetchModels(provider);
                    this.modelCache.set(provider.id, models);
                }

                for (const model of models) {
                    allModels.push({
                        id: `${provider.id}${model.id}`, // Unique ID: providerId/modelId
                        name: model.id,
                        family: 'copilot',
                        version: '1.0',
                        maxInputTokens: 120000, // Default approximation
                        maxOutputTokens: 8192, // Default approximation
                        capabilities: {
                            "imageInput": true,
                            "toolCalling": true
                        } // Default capabilities
                    });
                }
            } catch (error) {
                console.error(`Failed to fetch models for provider ${provider.name}:`, error);
                if (provider.modelName) {
                    allModels.push({
                        id: `${provider.id}/${provider.modelName}`,
                        name: provider.modelName,
                        family: provider.modelName,
                        version: '1.0',
                        maxInputTokens: 4096,
                        maxOutputTokens: 4096,
                        capabilities: {}
                    });
                }
            }
        }

        return allModels;
    }

    async provideLanguageModelChatResponse(
        model: vscode.LanguageModelChatInformation,
        messages: readonly vscode.LanguageModelChatRequestMessage[],
        options: vscode.ProvideLanguageModelChatResponseOptions,
        progress: vscode.Progress<vscode.LanguageModelResponsePart>,
        token: vscode.CancellationToken
    ): Promise<void> {
        // Parse providerId and modelId from the model.id
        const [providerId, ...modelIdParts] = model.id.split('/');
        const modelId = modelIdParts.join('/'); // Rejoin in case modelId contains slashes

        const config = vscode.workspace.getConfiguration('modelBridge');
        const providers = config.get<ProviderConfig[]>('providers') || [];
        const providerConfig = providers.find((p: ProviderConfig) => p.id === providerId);

        if (!providerConfig) {
            throw new Error(`Provider ${providerId} not found`);
        }

        const apiKey = await this.getApiKey(providerConfig);
        if (providerConfig.requiresApiKey !== false && !apiKey) {
            throw new Error(`API Key for ${providerId} is required but not set.`);
        }

        const messagesPayload = messages.map(m => {
            let content: any = '';
            const toolCalls: any[] = [];

            // Content is ReadonlyArray<LanguageModelInputPart | unknown>
            for (const part of m.content) {
                if (part instanceof vscode.LanguageModelTextPart) {
                    content += part.value;
                } else if (part instanceof vscode.LanguageModelToolCallPart) {
                    toolCalls.push({
                        type: 'function',
                        id: part.callId,
                        function: {
                            name: part.name,
                            arguments: JSON.stringify(part.input)
                        }
                    });
                } else if (part instanceof vscode.LanguageModelToolResultPart) {
                    return {
                        role: 'tool',
                        content: [{
                            type: 'tool-result',
                            toolCallId: part.callId,
                            toolName: 'unknown',
                            result: part.content
                        }]
                    } as any;
                }
            }

            if (toolCalls.length > 0) {
                return {
                    role: 'assistant',
                    content: null,
                    tool_calls: toolCalls
                } as any;
            }

            return {
                role: m.role === vscode.LanguageModelChatMessageRole.User ? 'user' : 'assistant',
                content: content
            } as const;
        });

        const headers: Record<string, string> = {
            'User-Agent': 'model-bridge/0.0.1'
        };
        // API key is handled by the provider factory usually, but for custom headers we can add it.
        // For Anthropic, apiKey is passed to the factory.

        let providerInstance;
        if (providerConfig.providerType === 'anthropic') {
            providerInstance = createAnthropic({
                apiKey: apiKey,
                baseURL: providerConfig.baseUrl, // Optional custom base URL
                headers: headers
            });
        } else {
            // Default to OpenAI compatible
            if (apiKey) {
                headers['Authorization'] = `Bearer ${apiKey}`;
            }
            providerInstance = createOpenAICompatible({
                name: providerConfig.id,
                baseURL: providerConfig.baseUrl,
                headers: headers
            });
        }

        // Map tools
        const tools: Record<string, any> = {};
        if (options.tools) {
            for (const tool of options.tools) {
                tools[tool.name] = {
                    description: tool.description,
                    parameters: tool.inputSchema,
                };
            }
        }

        try {
            const result = await streamText({
                model: providerInstance(modelId),
                messages: messagesPayload,
                tools: Object.keys(tools).length > 0 ? tools : undefined,
            });

            // We need to handle fullStream to get tool calls
            for await (const part of result.fullStream) {
                if (part.type === 'text-delta') {
                    progress.report(new vscode.LanguageModelTextPart(part.text));
                } else if (part.type === 'tool-call') {
                    progress.report(new vscode.LanguageModelToolCallPart(part.toolCallId, part.toolName, part.input as object));
                }
            }

        } catch (error) {
            console.error('Chat request failed:', error);
            throw error;
        }
    }

    async provideTokenCount(model: vscode.LanguageModelChatInformation, text: string | vscode.LanguageModelChatRequestMessage, token: vscode.CancellationToken): Promise<number> {
        // Simplified token counting (length / 4)
        let content = '';
        if (typeof text === 'string') {
            content = text;
        } else {
            for (const part of text.content) {
                if (part instanceof vscode.LanguageModelTextPart) {
                    content += part.value;
                }
            }
        }
        return Math.ceil(content.length / 4);
    }

    private async fetchModels(provider: ProviderConfig): Promise<OpenAIModel[]> {
        // Anthropic doesn't have a standard /models endpoint that returns a list like OpenAI
        // If it's Anthropic, we rely on modelName or return empty (fallback to modelName in provideLanguageModelChatInformation)
        if (provider.providerType === 'anthropic') {
            // If the user provided a modelName, we'll use that.
            // We can't easily fetch models from Anthropic API dynamically in a standard way.
            return [{ "id": "unknown", "created": 0, "object": "test", "owned_by": "test" }];
        }

        const apiKey = await this.getApiKey(provider);
        const headers: Record<string, string> = {
            'User-Agent': 'model-bridge/0.0.1'
        };
        if (apiKey) {
            headers['Authorization'] = `Bearer ${apiKey}`;
        }

        try {
            const response = await fetch(`${provider.baseUrl}/models`, {
                method: 'GET',
                headers: headers
            });

            if (!response.ok) {
                throw new Error(`Failed to fetch models: ${response.status}`);
            }

            const data = await response.json() as OpenAIModelsResponse;
            return data.data || [];
        } catch (error) {
            console.error(`Error fetching models from ${provider.baseUrl}:`, error);
            throw error;
        }
    }

    private async getApiKey(provider: ProviderConfig): Promise<string | undefined> {
        if (provider.requiresApiKey === false) {
            return undefined;
        }

        const key = await this.context.secrets.get(`modelBridge.apiKey.${provider.id}`);
        if (!key) {
            // Optional: Prompt user here or let the caller handle it.
            // For now, we'll return undefined and let caller throw if required.
            // But to be user friendly, we could prompt.
            // However, prompting during a fetch might be intrusive if it happens in background.
            // Let's just return undefined.
            return undefined;
        }
        return key;
    }
}

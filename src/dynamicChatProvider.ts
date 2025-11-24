import * as vscode from 'vscode';
import { createOpenAICompatible } from '@ai-sdk/openai-compatible';
import { streamText } from 'ai';

interface ProviderConfig {
    name: string;
    id: string;
    baseUrl: string;
    apiKey: string;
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
    constructor(private readonly context: vscode.ExtensionContext) { }

    async provideLanguageModelChatInformation(options: vscode.PrepareLanguageModelChatModelOptions, token: vscode.CancellationToken): Promise<vscode.LanguageModelChatInformation[]> {
        const config = vscode.workspace.getConfiguration('dynamicChatProviders');
        const providers = config.get<ProviderConfig[]>('providers') || [];

        const allModels: vscode.LanguageModelChatInformation[] = [];

        for (const provider of providers) {
            try {
                // Fetch models from the provider
                // We still use fetch here as the AI SDK is primarily for generation
                const models = await this.fetchModels(provider);
                for (const model of models) {
                    allModels.push({
                        id: `${provider.id}/${model.id}`, // Unique ID: providerId/modelId
                        name: model.id,
                        family: model.id,
                        version: '1.0',
                        maxInputTokens: 4096, // Default approximation
                        maxOutputTokens: 4096, // Default approximation
                        capabilities: {} // Default capabilities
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

        const config = vscode.workspace.getConfiguration('dynamicChatProviders');
        const providers = config.get<ProviderConfig[]>('providers') || [];
        const providerConfig = providers.find((p: ProviderConfig) => p.id === providerId);

        if (!providerConfig) {
            throw new Error(`Provider ${providerId} not found`);
        }

        const messagesPayload = messages.map(m => {
            let content = '';
            // Content is ReadonlyArray<LanguageModelInputPart | unknown>
            // We filter for text parts.
            for (const part of m.content) {
                if (part instanceof vscode.LanguageModelTextPart) {
                    content += part.value;
                }
            }

            return {
                role: m.role === vscode.LanguageModelChatMessageRole.User ? 'user' : 'assistant',
                content: content
            } as const;
        });

        const provider = createOpenAICompatible({
            name: providerConfig.id,
            baseURL: providerConfig.baseUrl,
            headers: {
                'Authorization': `Bearer ${providerConfig.apiKey}`
            }
        });

        try {
            const result = await streamText({
                model: provider(modelId),
                messages: messagesPayload,
            });

            for await (const textPart of result.textStream) {
                progress.report(new vscode.LanguageModelTextPart(textPart));
            }

        } catch (error) {
            console.error('Chat request failed:', error);
            throw error;
        }
    }

    async provideTokenCount(model: vscode.LanguageModelChatInformation, text: string | vscode.LanguageModelChatRequestMessage, token: vscode.CancellationToken): Promise<number> {
        // Simple approximation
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
        try {
            const response = await fetch(`${provider.baseUrl}/models`, {
                method: 'GET',
                headers: {
                    'Authorization': `Bearer ${provider.apiKey}`
                }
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
}

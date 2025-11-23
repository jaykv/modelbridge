import * as vscode from 'vscode';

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
        const provider = providers.find((p: ProviderConfig) => p.id === providerId);

        if (!provider) {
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
            };
        });

        // Use the specific model ID requested
        const requestBody = {
            model: modelId,
            messages: messagesPayload,
            stream: true
        };

        try {
            const response = await fetch(`${provider.baseUrl}/chat/completions`, {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    'Authorization': `Bearer ${provider.apiKey}`
                },
                body: JSON.stringify(requestBody)
            });

            if (!response.ok) {
                const text = await response.text();
                throw new Error(`API request failed: ${response.status} ${text}`);
            }

            if (!response.body) {
                throw new Error('No response body');
            }

            // Handle streaming response
            const reader = response.body.getReader();
            const decoder = new TextDecoder('utf-8');
            let buffer = '';

            while (true) {
                const { done, value } = await reader.read();
                if (done) break;

                buffer += decoder.decode(value, { stream: true });
                const lines = buffer.split('\n');
                buffer = lines.pop() || '';

                for (const line of lines) {
                    const trimmed = line.trim();
                    if (trimmed === '' || trimmed === 'data: [DONE]') continue;
                    if (trimmed.startsWith('data: ')) {
                        try {
                            const json = JSON.parse(trimmed.substring(6));
                            const content = json.choices[0]?.delta?.content;
                            if (content) {
                                progress.report(new vscode.LanguageModelTextPart(content));
                            }
                        } catch (e) {
                            console.error('Error parsing stream chunk:', e);
                        }
                    }
                }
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

import * as vscode from 'vscode';
import { DynamicChatProvider } from './provider';

export function activate(context: vscode.ExtensionContext) {
    console.log('Congratulations, your extension "model-bridge" is now active!');

    const provider = new DynamicChatProvider(context);

    // Register the LanguageModelChatProvider
    // The first argument is the provider ID, which should be unique.
    // However, looking at the API, it seems we register the provider and it returns information about models.
    // The ID here 'dynamic-chat-provider' is the *extension's* identifier for this provider.

    context.subscriptions.push(
        vscode.lm.registerLanguageModelChatProvider('model-bridge', provider)
    );

    context.subscriptions.push(vscode.commands.registerCommand('modelBridge.setApiKey', async () => {
        const providerId = await vscode.window.showInputBox({
            placeHolder: 'Enter Provider ID (e.g., openai)',
            prompt: 'Enter the ID of the provider you want to set the API key for'
        });

        if (!providerId) return;

        const apiKey = await vscode.window.showInputBox({
            placeHolder: 'Enter API Key',
            prompt: `Enter API Key for ${providerId}`,
            password: true
        });

        if (apiKey) {
            await context.secrets.store(`modelBridge.apiKey.${providerId}`, apiKey);
            vscode.window.showInformationMessage(`API Key for ${providerId} saved.`);
        }
    }));
}

export function deactivate() { }

import * as vscode from 'vscode';
import { DynamicChatProvider } from './dynamicChatProvider';

export function activate(context: vscode.ExtensionContext) {
    console.log('Congratulations, your extension "dynamic-model-chat-provider" is now active!');

    const provider = new DynamicChatProvider(context);

    // Register the LanguageModelChatProvider
    // The first argument is the provider ID, which should be unique.
    // However, looking at the API, it seems we register the provider and it returns information about models.
    // The ID here 'dynamic-chat-provider' is the *extension's* identifier for this provider.

    context.subscriptions.push(
        vscode.lm.registerLanguageModelChatProvider('dynamic-chat-provider', provider)
    );
}

export function deactivate() { }

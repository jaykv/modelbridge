# ModelBridge

**Bridge any LLM to VS Code.**

ModelBridge allows you to dynamically configure and use any OpenAI-compatible or Anthropic language model directly within VS Code's Chat interface. Connect to OpenAI, Anthropic, local LLMs (via LM Studio, Ollama, etc.), or any other compatible provider.

## Features

*   **Dynamic Configuration**: Add or remove providers via `settings.json` without reloading.
*   **Multi-Provider Support**: Native support for **OpenAI** and **Anthropic** APIs.
*   **Secure API Keys**: Store API keys safely using VS Code's Secret Storage.
*   **Tool Calling**: Supports tool calling for models that support it.
*   **Local LLM Ready**: Easily connect to local inference servers (no API key required).

## Configuration

Add the `modelBridge.providers` setting to your `settings.json`.

### OpenAI Example
```json
"modelBridge.providers": [
    {
        "name": "OpenAI",
        "id": "openai",
        "baseUrl": "https://api.openai.com/v1",
        "providerType": "openai",
        "requiresApiKey": true
    }
]
```

### Anthropic Example
```json
"modelBridge.providers": [
    {
        "name": "Anthropic",
        "id": "anthropic",
        "baseUrl": "https://api.anthropic.com/v1",
        "providerType": "anthropic",
        "requiresApiKey": true,
        "modelName": "claude-3-5-sonnet-20240620"
    }
]
```

### Local LLM Example (e.g., LM Studio)
```json
"modelBridge.providers": [
    {
        "name": "Local LLM",
        "id": "local-llm",
        "baseUrl": "http://localhost:1234/v1",
        "providerType": "openai",
        "requiresApiKey": false,
        "modelName": "local-model"
    }
]
```

## Setting API Keys

For providers that require an API key (`requiresApiKey: true`):

1.  Open the Command Palette (`Cmd+Shift+P` / `Ctrl+Shift+P`).
2.  Run **`ModelBridge: Set API Key`**.
3.  Enter the **Provider ID** (e.g., `openai` or `anthropic` as defined in your settings).
4.  Paste your API Key.

## Usage

1.  Open the VS Code Chat view.
2.  Click the model picker.
3.  Select your configured provider (e.g., `OpenAI/gpt-4o`, `Anthropic/claude-3-5-sonnet`).
4.  Start chatting!

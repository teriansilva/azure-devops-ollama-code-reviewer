/**
 * Ollama API client for the PR generator web UI.
 * Calls the Ollama API through the configured service endpoint.
 */

export interface ServiceEndpointDetails {
    url: string;
    model: string;
    bearerToken?: string;
}

export interface OllamaMessage {
    role: 'system' | 'user' | 'assistant';
    content: string;
}

export interface OllamaResponse {
    message?: {
        content: string;
    };
    choices?: Array<{
        message: {
            content: string;
        };
    }>;
    error?: string;
}

/**
 * Generate a response from the Ollama API.
 * Supports both Ollama native format and OpenAI-compatible format.
 */
export async function generateCompletion(
    endpoint: ServiceEndpointDetails,
    systemPrompt: string,
    userPrompt: string
): Promise<string> {
    const messages: OllamaMessage[] = [
        { role: 'system', content: systemPrompt },
        { role: 'user', content: userPrompt }
    ];

    const headers: Record<string, string> = {
        'Content-Type': 'application/json'
    };

    if (endpoint.bearerToken) {
        headers['Authorization'] = `Bearer ${endpoint.bearerToken}`;
    }

    const body = JSON.stringify({
        model: endpoint.model,
        messages: messages,
        stream: false
    });

    const response = await fetch(endpoint.url, {
        method: 'POST',
        headers: headers,
        body: body
    });

    if (!response.ok) {
        const errorText = await response.text();
        throw new Error(`Ollama API error (${response.status}): ${errorText}`);
    }

    const data: OllamaResponse = await response.json();

    // Handle Ollama native format
    if (data.message?.content) {
        return data.message.content;
    }

    // Handle OpenAI-compatible format
    if (data.choices && data.choices.length > 0) {
        return data.choices[0].message.content;
    }

    if (data.error) {
        throw new Error(`Ollama API error: ${data.error}`);
    }

    throw new Error('Unexpected response format from Ollama API');
}

/**
 * Generate PR title and description using a combined prompt.
 */
export async function generatePRContent(
    endpoint: ServiceEndpointDetails,
    prompt: string
): Promise<string> {
    const systemPrompt = `You are an expert developer assistant specializing in writing clear, professional pull request titles and descriptions. 
You analyze code changes, understand their purpose, and communicate them effectively to reviewers.
Always be concise, accurate, and helpful.`;

    return generateCompletion(endpoint, systemPrompt, prompt);
}

/**
 * Prompts for AI-powered PR title and description generation.
 * Separate from the pipeline task prompts - this is for the web UI feature.
 */

export interface WorkItemInfo {
    id: number;
    title: string;
    type: string;
    description?: string;
}

export interface PrComment {
    author: string;
    content: string;
    threadContext?: string;
}

export interface GenerationContext {
    diff: string;
    workItems: WorkItemInfo[];
    comments: PrComment[];
    sourceBranch: string;
    targetBranch: string;
    existingTitle?: string;
    existingDescription?: string;
}

/**
 * Build the prompt for generating a PR title.
 */
export function buildTitlePrompt(context: GenerationContext): string {
    const workItemsSection = context.workItems.length > 0
        ? `\n## Linked Work Items\n${context.workItems.map(wi => 
            `- [${wi.type}] #${wi.id}: ${wi.title}${wi.description ? `\n  Description: ${wi.description}` : ''}`
        ).join('\n')}`
        : '';

    const commentsSection = context.comments.length > 0
        ? `\n## Existing PR Comments\n${context.comments.map(c => 
            `- ${c.author}: ${c.content}`
        ).join('\n')}`
        : '';

    return `You are an expert at writing clear, concise pull request titles.

Analyze the following pull request information and generate a suitable title.

## Branch Information
- Source: ${context.sourceBranch}
- Target: ${context.targetBranch}
${context.existingTitle ? `- Current Title: ${context.existingTitle}` : ''}

## Code Changes (Diff)
\`\`\`diff
${context.diff}
\`\`\`
${workItemsSection}
${commentsSection}

## Instructions
1. Create a concise, imperative title (max 72 characters)
2. Start with a verb (Add, Fix, Update, Refactor, Remove, Implement, etc.)
3. Summarize the main purpose of the changes
4. If linked to work items, consider including the work item ID (e.g., "Fix #123: ...")
5. Be specific but brief

## Response Format
Respond with ONLY the title text, nothing else. No quotes, no prefixes, just the title.`;
}

/**
 * Build the prompt for generating a PR description.
 */
export function buildDescriptionPrompt(context: GenerationContext, generatedTitle: string): string {
    const workItemsSection = context.workItems.length > 0
        ? `\n## Linked Work Items\n${context.workItems.map(wi => 
            `- [${wi.type}] #${wi.id}: ${wi.title}${wi.description ? `\n  Description: ${wi.description}` : ''}`
        ).join('\n')}`
        : '';

    const commentsSection = context.comments.length > 0
        ? `\n## Existing PR Comments\n${context.comments.map(c => 
            `- ${c.author}: ${c.content}`
        ).join('\n')}`
        : '';

    return `You are an expert at writing clear, informative pull request descriptions.

Analyze the following pull request information and generate a comprehensive description.

## PR Title
${generatedTitle}

## Branch Information
- Source: ${context.sourceBranch}
- Target: ${context.targetBranch}

## Code Changes (Diff)
\`\`\`diff
${context.diff}
\`\`\`
${workItemsSection}
${commentsSection}

## Instructions
Generate a well-structured PR description using the following format:

### Summary
[2-3 sentences explaining what this PR does and why]

### Changes
[Bullet list of the key changes made]

### Related Work Items
[Reference any linked work items with context on how this PR addresses them]

### Testing
[Suggest what should be tested or verified]

## Response Format
Respond with ONLY the markdown description content. Do not wrap it in code blocks.
Use proper markdown formatting with headers (###), bullet points, and code references where appropriate.`;
}

/**
 * Build a combined prompt for generating both title and description in one pass.
 */
export function buildCombinedPrompt(context: GenerationContext): string {
    const workItemsSection = context.workItems.length > 0
        ? `\n## Linked Work Items\n${context.workItems.map(wi => 
            `- [${wi.type}] #${wi.id}: ${wi.title}${wi.description ? `\n  Description: ${wi.description}` : ''}`
        ).join('\n')}`
        : '';

    const commentsSection = context.comments.length > 0
        ? `\n## Existing PR Comments\n${context.comments.map(c => 
            `- ${c.author}: ${c.content}`
        ).join('\n')}`
        : '';

    return `You are an expert at writing clear, informative pull request titles and descriptions.

Analyze the following pull request information and generate both a title and description.

## Branch Information
- Source: ${context.sourceBranch}
- Target: ${context.targetBranch}
${context.existingTitle ? `- Current Title: ${context.existingTitle}` : ''}
${context.existingDescription ? `- Current Description: ${context.existingDescription}` : ''}

## Code Changes (Diff)
\`\`\`diff
${context.diff}
\`\`\`
${workItemsSection}
${commentsSection}

## Instructions

### For the Title:
1. Create a concise, imperative title (max 72 characters)
2. Start with a verb (Add, Fix, Update, Refactor, Remove, Implement, etc.)
3. Summarize the main purpose of the changes
4. If linked to work items, consider including the work item ID

### For the Description:
Generate a well-structured description with these sections:
- **Summary**: 2-3 sentences explaining what and why
- **Changes**: Bullet list of key changes
- **Related Work Items**: Context on linked work items
- **Testing**: What should be tested/verified

## Response Format
Respond in this exact format:

TITLE: [your generated title here]

DESCRIPTION:
[your generated description in markdown format]`;
}

/**
 * Parse the combined response from the AI.
 */
export function parseCombinedResponse(response: string): { title: string; description: string } {
    const titleMatch = response.match(/TITLE:\s*(.+?)(?:\n|DESCRIPTION:)/s);
    const descriptionMatch = response.match(/DESCRIPTION:\s*([\s\S]+)$/);

    const title = titleMatch ? titleMatch[1].trim() : '';
    const description = descriptionMatch ? descriptionMatch[1].trim() : '';

    return { title, description };
}

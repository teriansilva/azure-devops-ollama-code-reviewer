/**
 * Main entry point for the PR Generator web extension.
 * Handles SDK initialization and orchestrates the generation flow.
 */

import * as SDK from 'azure-devops-extension-sdk';
import { ServiceEndpoint } from 'azure-devops-extension-api/ServiceEndpoint';
import {
    getServiceEndpoints,
    getServiceEndpointDetails,
    getPullRequest,
    getPullRequestFileDiffs,
    getLinkedWorkItems,
    getPullRequestComments,
    updatePullRequest,
    getPullRequestContext,
    getProjectContext
} from './pr-api';
import { generatePRContent, ServiceEndpointDetails } from './ollama-client';
import { buildCombinedPrompt, parseCombinedResponse, GenerationContext } from './prompts';

// UI Elements
let endpointSelect: HTMLSelectElement;
let generateBtn: HTMLButtonElement;
let applyBtn: HTMLButtonElement;
let cancelBtn: HTMLButtonElement;
let regenerateBtn: HTMLButtonElement;
let titleInput: HTMLInputElement;
let descriptionTextarea: HTMLTextAreaElement;
let loadingSection: HTMLElement;
let resultSection: HTMLElement;
let setupSection: HTMLElement;
let errorSection: HTMLElement;
let errorMessage: HTMLElement;

// State
let currentEndpoints: ServiceEndpoint[] = [];
let prContext: { repositoryId: string; pullRequestId: number } | null = null;

/**
 * Initialize the SDK and UI.
 */
async function init(): Promise<void> {
    await SDK.init();
    await SDK.ready();

    // Get UI elements
    endpointSelect = document.getElementById('endpoint-select') as HTMLSelectElement;
    generateBtn = document.getElementById('generate-btn') as HTMLButtonElement;
    applyBtn = document.getElementById('apply-btn') as HTMLButtonElement;
    cancelBtn = document.getElementById('cancel-btn') as HTMLButtonElement;
    regenerateBtn = document.getElementById('regenerate-btn') as HTMLButtonElement;
    titleInput = document.getElementById('title-input') as HTMLInputElement;
    descriptionTextarea = document.getElementById('description-textarea') as HTMLTextAreaElement;
    loadingSection = document.getElementById('loading-section') as HTMLElement;
    resultSection = document.getElementById('result-section') as HTMLElement;
    setupSection = document.getElementById('setup-section') as HTMLElement;
    errorSection = document.getElementById('error-section') as HTMLElement;
    errorMessage = document.getElementById('error-message') as HTMLElement;

    // Get PR context
    prContext = getPullRequestContext();

    if (!prContext) {
        showError('Could not determine pull request context. Please try again from the PR page.');
        return;
    }

    // Load available service endpoints
    await loadServiceEndpoints();

    // Set up event handlers
    setupEventHandlers();

    // Notify host that we're ready
    SDK.notifyLoadSucceeded();
}

/**
 * Load available service endpoints and update UI.
 */
async function loadServiceEndpoints(): Promise<void> {
    try {
        currentEndpoints = await getServiceEndpoints();

        if (currentEndpoints.length === 0) {
            showSetupInstructions();
            return;
        }

        // Populate dropdown
        endpointSelect.innerHTML = '';
        for (const endpoint of currentEndpoints) {
            const option = document.createElement('option');
            option.value = endpoint.id!;
            option.textContent = endpoint.name;
            endpointSelect.appendChild(option);
        }

        showGenerateSection();
    } catch (error) {
        console.error('Failed to load service endpoints:', error);
        showSetupInstructions();
    }
}

/**
 * Show the setup instructions section.
 */
async function showSetupInstructions(): Promise<void> {
    setupSection.style.display = 'block';
    loadingSection.style.display = 'none';
    resultSection.style.display = 'none';
    errorSection.style.display = 'none';

    // Update the settings link
    const settingsLink = document.getElementById('settings-link') as HTMLAnchorElement;
    if (settingsLink) {
        try {
            const { projectName } = await getProjectContext();
            const orgUrl = SDK.getHost().name;
            settingsLink.href = `/${projectName}/_settings/adminservices`;
        } catch {
            settingsLink.href = '/_settings/adminservices';
        }
    }
}

/**
 * Show the generate section.
 */
function showGenerateSection(): void {
    setupSection.style.display = 'none';
    loadingSection.style.display = 'none';
    resultSection.style.display = 'none';
    errorSection.style.display = 'none';
    
    // Show endpoint selector and generate button
    document.getElementById('generate-section')!.style.display = 'block';
}

/**
 * Show loading state.
 */
function showLoading(message: string): void {
    setupSection.style.display = 'none';
    document.getElementById('generate-section')!.style.display = 'none';
    resultSection.style.display = 'none';
    errorSection.style.display = 'none';
    loadingSection.style.display = 'flex';
    
    const loadingText = document.getElementById('loading-text');
    if (loadingText) {
        loadingText.textContent = message;
    }
}

/**
 * Show results section.
 */
function showResults(title: string, description: string): void {
    loadingSection.style.display = 'none';
    setupSection.style.display = 'none';
    errorSection.style.display = 'none';
    document.getElementById('generate-section')!.style.display = 'none';
    resultSection.style.display = 'block';

    titleInput.value = title;
    descriptionTextarea.value = description;
}

/**
 * Show error message.
 */
function showError(message: string): void {
    loadingSection.style.display = 'none';
    resultSection.style.display = 'none';
    setupSection.style.display = 'none';
    errorSection.style.display = 'block';
    errorMessage.textContent = message;
}

/**
 * Set up event handlers.
 */
function setupEventHandlers(): void {
    generateBtn.addEventListener('click', handleGenerate);
    applyBtn.addEventListener('click', handleApply);
    cancelBtn.addEventListener('click', handleCancel);
    regenerateBtn.addEventListener('click', handleRegenerate);

    // Allow retry from error
    const retryBtn = document.getElementById('retry-btn');
    if (retryBtn) {
        retryBtn.addEventListener('click', () => {
            errorSection.style.display = 'none';
            showGenerateSection();
        });
    }
}

/**
 * Handle generate button click.
 */
async function handleGenerate(): Promise<void> {
    if (!prContext) {
        showError('No pull request context available');
        return;
    }

    const selectedEndpointId = endpointSelect.value;
    if (!selectedEndpointId) {
        showError('Please select a service endpoint');
        return;
    }

    showLoading('Gathering PR information...');

    try {
        // Get endpoint details
        const endpointDetails = await getServiceEndpointDetails(selectedEndpointId);

        // Gather PR data
        showLoading('Fetching PR details...');
        const pr = await getPullRequest(prContext.repositoryId, prContext.pullRequestId);

        showLoading('Analyzing changes...');
        const diff = await getPullRequestFileDiffs(prContext.repositoryId, prContext.pullRequestId);

        showLoading('Fetching linked work items...');
        const workItems = await getLinkedWorkItems(prContext.repositoryId, prContext.pullRequestId);

        showLoading('Fetching PR comments...');
        const comments = await getPullRequestComments(prContext.repositoryId, prContext.pullRequestId);

        // Build context
        const context: GenerationContext = {
            diff,
            workItems,
            comments,
            sourceBranch: pr.sourceRefName?.replace('refs/heads/', '') || 'unknown',
            targetBranch: pr.targetRefName?.replace('refs/heads/', '') || 'unknown',
            existingTitle: pr.title,
            existingDescription: pr.description
        };

        // Generate content
        showLoading('Generating title and description with AI...');
        const prompt = buildCombinedPrompt(context);
        const response = await generatePRContent(endpointDetails, prompt);
        const { title, description } = parseCombinedResponse(response);

        if (!title && !description) {
            showError('AI returned an empty response. Please try again.');
            return;
        }

        showResults(title || pr.title || '', description || pr.description || '');

    } catch (error) {
        console.error('Generation failed:', error);
        showError(`Generation failed: ${error instanceof Error ? error.message : 'Unknown error'}`);
    }
}

/**
 * Handle apply button click.
 */
async function handleApply(): Promise<void> {
    if (!prContext) {
        showError('No pull request context available');
        return;
    }

    const title = titleInput.value.trim();
    const description = descriptionTextarea.value.trim();

    if (!title) {
        showError('Title cannot be empty');
        return;
    }

    showLoading('Applying changes to PR...');

    try {
        await updatePullRequest(
            prContext.repositoryId,
            prContext.pullRequestId,
            title,
            description
        );

        // Close the dialog
        const config = SDK.getConfiguration();
        if (config.dialog) {
            config.dialog.close(true);
        } else {
            // Fallback: show success and close
            window.close();
        }

    } catch (error) {
        console.error('Failed to update PR:', error);
        showError(`Failed to update PR: ${error instanceof Error ? error.message : 'Unknown error'}`);
    }
}

/**
 * Handle cancel button click.
 */
function handleCancel(): void {
    const config = SDK.getConfiguration();
    if (config.dialog) {
        config.dialog.close(false);
    } else {
        window.close();
    }
}

/**
 * Handle regenerate button click.
 */
function handleRegenerate(): void {
    showGenerateSection();
    handleGenerate();
}

// Initialize when DOM is ready
document.addEventListener('DOMContentLoaded', init);

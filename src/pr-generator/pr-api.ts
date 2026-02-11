/**
 * Azure DevOps REST API client for PR operations.
 * Used by the web UI to fetch PR data and update PR title/description.
 */

import * as SDK from 'azure-devops-extension-sdk';
import { IProjectPageService, CommonServiceIds, ILocationService, getClient } from 'azure-devops-extension-api';
import { GitRestClient, GitPullRequest, GitPullRequestCommentThread } from 'azure-devops-extension-api/Git';
import { WorkItemTrackingRestClient, WorkItem } from 'azure-devops-extension-api/WorkItemTracking';
import { ServiceEndpointRestClient, ServiceEndpoint } from 'azure-devops-extension-api/ServiceEndpoint';
import { WorkItemInfo, PrComment } from './prompts';
import { ServiceEndpointDetails } from './ollama-client';

const SERVICE_ENDPOINT_TYPE = 'OllamaPRGenerator';

/**
 * Get the base URL and access token for REST API calls.
 * Uses relative URLs to work with both Azure DevOps cloud and on-premise TFS.
 */
async function getRestApiContext(): Promise<{ baseUrl: string; accessToken: string }> {
    const accessToken = await SDK.getAccessToken();
    
    // Use empty baseUrl for relative URLs - works with both cloud and on-premise TFS
    // The browser will resolve relative URLs based on the current origin
    return { baseUrl: '', accessToken };
}

/**
 * Get the current project context.
 */
export async function getProjectContext(): Promise<{ projectId: string; projectName: string }> {
    // First try to get from panel configuration (when opened from action menu)
    const config = SDK.getConfiguration();
    if (config && config.projectId) {
        return {
            projectId: config.projectId,
            projectName: config.projectName || 'Unknown'
        };
    }
    
    // Fall back to project page service
    try {
        const projectService = await SDK.getService<IProjectPageService>(CommonServiceIds.ProjectPageService);
        const project = await projectService.getProject();
        
        if (project) {
            return {
                projectId: project.id,
                projectName: project.name
            };
        }
    } catch (error) {
        console.error('Failed to get project from service:', error);
    }
    
    throw new Error('Could not determine current project. Project context not available.');
}

/**
 * Get available Ollama PR Generator service endpoints for the current project.
 */
export async function getServiceEndpoints(): Promise<ServiceEndpoint[]> {
    const { projectId } = await getProjectContext();
    console.log('getServiceEndpoints: got projectId =', projectId);
    
    try {
        console.log('getServiceEndpoints: getting API context...');
        const { baseUrl, accessToken } = await getRestApiContext();
        console.log('getServiceEndpoints: baseUrl =', baseUrl);
        
        // Use Service Endpoint REST API directly
        const url = `${baseUrl}/${projectId}/_apis/serviceendpoint/endpoints?type=${SERVICE_ENDPOINT_TYPE}&api-version=7.1`;
        console.log('getServiceEndpoints: fetching from', url);
        
        const response = await fetch(url, {
            headers: {
                'Authorization': `Bearer ${accessToken}`,
                'Content-Type': 'application/json'
            }
        });
        
        if (!response.ok) {
            const errorText = await response.text();
            console.error('getServiceEndpoints: HTTP error response:', errorText);
            throw new Error(`HTTP ${response.status}: ${response.statusText}`);
        }
        
        const data = await response.json();
        console.log('getServiceEndpoints: got endpoints =', data);
        return data.value || [];
    } catch (error) {
        console.error('getServiceEndpoints: ERROR =', error);
        throw error;
    }
}

/**
 * Get service endpoint details including credentials.
 */
export async function getServiceEndpointDetails(endpointId: string): Promise<ServiceEndpointDetails> {
    const { projectId } = await getProjectContext();
    const { baseUrl, accessToken } = await getRestApiContext();
    
    const url = `${baseUrl}/${projectId}/_apis/serviceendpoint/endpoints/${endpointId}?api-version=7.1`;
    
    const response = await fetch(url, {
        headers: {
            'Authorization': `Bearer ${accessToken}`,
            'Content-Type': 'application/json'
        }
    });
    
    if (!response.ok) {
        throw new Error(`HTTP ${response.status}: ${response.statusText}`);
    }
    
    const endpoint = await response.json();

    const model = endpoint.data?.['model'] || 'llama3';
    const endpointUrl = endpoint.url || '';
    const bearerToken = endpoint.authorization?.parameters?.['apitoken'] || undefined;

    return {
        url: endpointUrl,
        model,
        bearerToken
    };
}

/**
 * Get pull request details.
 */
export async function getPullRequest(repositoryId: string, pullRequestId: number): Promise<GitPullRequest> {
    const { projectId } = await getProjectContext();
    const client = getClient(GitRestClient);
    
    return client.getPullRequest(repositoryId, pullRequestId, projectId);
}

/**
 * Get the diff/changes for a pull request.
 */
export async function getPullRequestDiff(repositoryId: string, pullRequestId: number): Promise<string> {
    const { projectId } = await getProjectContext();
    const client = getClient(GitRestClient);
    
    // Get the iterations (versions) of the PR
    const iterations = await client.getPullRequestIterations(repositoryId, pullRequestId, projectId);
    
    if (!iterations || iterations.length === 0) {
        return '';
    }

    // Get the latest iteration
    const latestIteration = iterations[iterations.length - 1];
    
    // Get the changes for this iteration
    const changes = await client.getPullRequestIterationChanges(
        repositoryId,
        pullRequestId,
        latestIteration.id!,
        projectId
    );

    // Build a summary of changes (we can't get full diff content via the API easily,
    // so we'll summarize the changed files and their change types)
    const changeList: string[] = [];
    
    if (changes.changeEntries) {
        for (const change of changes.changeEntries) {
            const path = change.item?.path || 'unknown';
            const changeType = change.changeType || 'modified';
            changeList.push(`${changeType}: ${path}`);
        }
    }

    // For a more detailed diff, we would need to fetch file contents
    // For now, we return a summary of changed files
    return changeList.join('\n') || 'No changes found';
}

/**
 * Get detailed file diffs for a pull request.
 */
export async function getPullRequestFileDiffs(repositoryId: string, pullRequestId: number): Promise<string> {
    const { projectId } = await getProjectContext();
    const client = getClient(GitRestClient);
    
    const pr = await client.getPullRequest(repositoryId, pullRequestId, projectId);
    
    // Get commits in the PR
    const commits = await client.getPullRequestCommits(repositoryId, pullRequestId, projectId);
    
    if (!commits || commits.length === 0) {
        return 'No commits found';
    }

    const diffParts: string[] = [];
    
    // Get changes from the PR iterations for a more complete view
    const iterations = await client.getPullRequestIterations(repositoryId, pullRequestId, projectId);
    
    if (iterations && iterations.length > 0) {
        const latestIteration = iterations[iterations.length - 1];
        const changes = await client.getPullRequestIterationChanges(
            repositoryId,
            pullRequestId,
            latestIteration.id!,
            projectId
        );

        if (changes.changeEntries) {
            for (const change of changes.changeEntries) {
                const path = change.item?.path || 'unknown';
                const changeType = getChangeTypeName(change.changeType);
                diffParts.push(`[${changeType}] ${path}`);
            }
        }
    }

    // Add commit messages for additional context
    diffParts.push('\n--- Commit Messages ---');
    for (const commit of commits.slice(0, 10)) { // Limit to 10 commits
        diffParts.push(`• ${commit.comment || 'No message'}`);
    }

    return diffParts.join('\n');
}

function getChangeTypeName(changeType: any): string {
    // Map change type enum to readable string
    const changeTypes: Record<number, string> = {
        1: 'Add',
        2: 'Edit',
        4: 'Encoding',
        8: 'Rename',
        16: 'Delete',
        32: 'Undelete',
        64: 'Branch',
        128: 'Merge',
        256: 'Lock',
        512: 'Rollback',
        1024: 'SourceRename',
        2048: 'TargetRename',
        4096: 'Property'
    };
    
    if (typeof changeType === 'number') {
        return changeTypes[changeType] || 'Modified';
    }
    return String(changeType);
}

/**
 * Get linked work items for a pull request.
 */
export async function getLinkedWorkItems(repositoryId: string, pullRequestId: number): Promise<WorkItemInfo[]> {
    const { projectId } = await getProjectContext();
    const gitClient = getClient(GitRestClient);
    const witClient = getClient(WorkItemTrackingRestClient);
    
    // Get work item refs linked to the PR
    const workItemRefs = await gitClient.getPullRequestWorkItemRefs(repositoryId, pullRequestId, projectId);
    
    if (!workItemRefs || workItemRefs.length === 0) {
        return [];
    }

    // Get full work item details
    const workItemIds = workItemRefs.map(ref => parseInt(ref.id!, 10)).filter(id => !isNaN(id));
    
    if (workItemIds.length === 0) {
        return [];
    }

    const workItems = await witClient.getWorkItems(workItemIds, projectId, ['System.Title', 'System.WorkItemType', 'System.Description']);
    
    return workItems.map((wi: WorkItem) => ({
        id: wi.id!,
        title: wi.fields?.['System.Title'] || 'Untitled',
        type: wi.fields?.['System.WorkItemType'] || 'Unknown',
        description: stripHtml(wi.fields?.['System.Description'] || '')
    }));
}

/**
 * Strip HTML tags from a string (for work item descriptions).
 */
function stripHtml(html: string): string {
    if (!html) return '';
    
    // Simple HTML tag removal - works in browser
    const div = document.createElement('div');
    div.innerHTML = html;
    return div.textContent || div.innerText || '';
}

/**
 * Get comment threads from the pull request.
 */
export async function getPullRequestComments(repositoryId: string, pullRequestId: number): Promise<PrComment[]> {
    const { projectId } = await getProjectContext();
    const client = getClient(GitRestClient);
    
    const threads = await client.getThreads(repositoryId, pullRequestId, projectId);
    
    if (!threads) {
        return [];
    }

    const comments: PrComment[] = [];
    
    for (const thread of threads) {
        // Skip system-generated threads and deleted threads
        if (thread.isDeleted) {
            continue;
        }

        if (thread.comments) {
            for (const comment of thread.comments) {
                // Skip deleted comments and system comments
                if (comment.isDeleted || comment.commentType === 2) { // 2 = system
                    continue;
                }

                comments.push({
                    author: comment.author?.displayName || 'Unknown',
                    content: comment.content || '',
                    threadContext: thread.threadContext?.filePath || undefined
                });
            }
        }
    }

    return comments;
}

/**
 * Update pull request title and description.
 */
export async function updatePullRequest(
    repositoryId: string,
    pullRequestId: number,
    title: string,
    description: string
): Promise<GitPullRequest> {
    const { projectId } = await getProjectContext();
    const client = getClient(GitRestClient);
    
    const updatePayload: GitPullRequest = {
        title: title,
        description: description
    } as GitPullRequest;

    return client.updatePullRequest(updatePayload, repositoryId, pullRequestId, projectId);
}

/**
 * Get the PR context from the contribution action or panel configuration.
 */
export function getPullRequestContext(): { repositoryId: string; pullRequestId: number } | null {
    const config = SDK.getConfiguration();
    
    // Check for direct repositoryId/pullRequestId (from panel configuration)
    if (config && config.repositoryId && config.pullRequestId) {
        return {
            repositoryId: config.repositoryId,
            pullRequestId: config.pullRequestId
        };
    }
    
    if (config && config.pullRequest) {
        return {
            repositoryId: config.pullRequest.repository?.id || config.repositoryId,
            pullRequestId: config.pullRequest.pullRequestId
        };
    }
    
    // Try to get from action context
    if (config && config.actionContext) {
        const pr = config.actionContext.pullRequest;
        if (pr) {
            return {
                repositoryId: pr.repository?.id,
                pullRequestId: pr.pullRequestId
            };
        }
    }

    return null;
}

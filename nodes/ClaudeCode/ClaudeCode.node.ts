import {
	IDataObject,
	IExecuteFunctions,
	INodeExecutionData,
	INodeType,
	INodeTypeDescription,
	NodeOperationError,
} from 'n8n-workflow';
import { spawn } from 'child_process';

type ClaudeResult = {
	stdout: string;
	stderr: string;
	exitCode: number;
};

function runClaude(
	prompt: string,
	workingDirectory: string | undefined,
	timeoutMs: number,
): Promise<ClaudeResult> {
	return new Promise((resolve, reject) => {
		const args = ['--print', '--dangerously-skip-permissions', prompt];

		const proc = spawn('claude', args, {
			cwd: workingDirectory || undefined,
			env: { ...process.env },
		});

		let stdout = '';
		let stderr = '';
		let settled = false;

		const settle = (fn: () => void) => {
			if (!settled) {
				settled = true;
				fn();
			}
		};

		proc.stdout.on('data', (chunk: Buffer) => {
			stdout += chunk.toString('utf8');
		});

		proc.stderr.on('data', (chunk: Buffer) => {
			stderr += chunk.toString('utf8');
		});

		let timer: ReturnType<typeof setTimeout> | undefined;

		if (timeoutMs > 0) {
			timer = setTimeout(() => {
				proc.kill('SIGTERM');
				settle(() => reject(new Error(`Claude Code timed out after ${timeoutMs / 1000}s`)));
			}, timeoutMs);
		}

		proc.on('close', (code) => {
			if (timer) clearTimeout(timer);
			const exitCode = code ?? -1;
			if (exitCode !== 0) {
				settle(() =>
					reject(
						new Error(
							`Claude Code exited with code ${exitCode}${stderr ? `\nstderr: ${stderr.trim()}` : ''}`,
						),
					),
				);
			} else {
				settle(() => resolve({ stdout, stderr, exitCode }));
			}
		});

		proc.on('error', (err) => {
			if (timer) clearTimeout(timer);
			settle(() =>
				reject(
					new Error(
						`Failed to spawn 'claude': ${err.message}. Is the Claude Code CLI installed and in PATH?`,
					),
				),
			);
		});
	});
}

export class ClaudeCode implements INodeType {
	description: INodeTypeDescription = {
		displayName: 'Claude Code',
		name: 'claudeCode',
		icon: 'file:claudeCode.svg',
		group: ['transform'],
		version: 1,
		description: 'Run a prompt with the Claude Code CLI and return its output',
		defaults: {
			name: 'Claude Code',
		},
		inputs: ['main'],
		outputs: ['main'],
		properties: [
			{
				displayName: 'Prompt',
				name: 'prompt',
				type: 'string',
				typeOptions: { rows: 5 },
				default: '',
				required: true,
				description: 'The prompt to send to Claude Code',
				placeholder: 'Describe what you want Claude Code to do…',
			},
			{
				displayName: 'Working Directory',
				name: 'workingDirectory',
				type: 'string',
				default: '',
				description:
					'Directory in which to run Claude Code. Leave empty to use the n8n process directory.',
			},
			{
				displayName: 'Timeout (seconds)',
				name: 'timeout',
				type: 'number',
				default: 300,
				typeOptions: { minValue: 0 },
				description: 'Maximum seconds to wait for Claude Code. Set to 0 for no timeout.',
			},
			{
				displayName: 'Include Stderr',
				name: 'includeStderr',
				type: 'boolean',
				default: false,
				description: 'Whether to include stderr output in the returned data',
			},
		],
	};

	async execute(this: IExecuteFunctions): Promise<INodeExecutionData[][]> {
		const items = this.getInputData();
		const returnData: INodeExecutionData[] = [];

		for (let i = 0; i < items.length; i++) {
			try {
				const prompt = this.getNodeParameter('prompt', i) as string;
				const workingDirectory = this.getNodeParameter('workingDirectory', i) as string;
				const timeout = this.getNodeParameter('timeout', i) as number;
				const includeStderr = this.getNodeParameter('includeStderr', i) as boolean;

				const result = await runClaude(
					prompt,
					workingDirectory || undefined,
					timeout * 1000,
				);

				const json: IDataObject = {
					output: result.stdout.trim(),
					exitCode: result.exitCode,
					prompt,
				};

				if (includeStderr && result.stderr) {
					json.stderr = result.stderr.trim();
				}

				returnData.push({ json });
			} catch (error: unknown) {
				if (this.continueOnFail()) {
					const message = error instanceof Error ? error.message : String(error);
					returnData.push({ json: { error: message } });
					continue;
				}
				throw new NodeOperationError(
					this.getNode(),
					error instanceof Error ? error : new Error(String(error)),
					{ itemIndex: i },
				);
			}
		}

		return [returnData];
	}
}

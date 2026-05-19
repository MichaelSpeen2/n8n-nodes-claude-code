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

type ClaudeJsonOutput = {
	type?: string;
	subtype?: string;
	result?: string;
	cost_usd?: number;
	duration_ms?: number;
	duration_api_ms?: number;
	num_turns?: number;
	session_id?: string;
};

function runClaude(args: string[], workingDirectory: string | undefined, timeoutMs: number): Promise<ClaudeResult> {
	return new Promise((resolve, reject) => {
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

function splitTools(input: string): string[] {
	return input.split(',').map((t) => t.trim()).filter(Boolean);
}

function splitPaths(input: string): string[] {
	return input.split(/\s+/).filter(Boolean);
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
			// ── Core ──────────────────────────────────────────────────────────
			{
				displayName: 'Prompt',
				name: 'prompt',
				type: 'string',
				typeOptions: { rows: 5 },
				default: '',
				required: true,
				description: 'The task to send to Claude Code',
				placeholder: 'Describe what you want Claude Code to do…',
			},
			{
				displayName: 'Working Directory',
				name: 'workingDirectory',
				type: 'string',
				default: '',
				description: 'Directory to run Claude Code in. Leave empty to use the n8n process directory.',
			},
			{
				displayName: 'Timeout (seconds)',
				name: 'timeout',
				type: 'number',
				default: 300,
				typeOptions: { minValue: 0 },
				description: 'Kill the process after N seconds. Set to 0 for no timeout.',
			},
			{
				displayName: 'Include Stderr',
				name: 'includeStderr',
				type: 'boolean',
				default: false,
				description: 'Whether to include stderr in the output data',
			},

			// ── Model ─────────────────────────────────────────────────────────
			{
				displayName: 'Override Model',
				name: 'useModel',
				type: 'boolean',
				default: false,
				description: 'Whether to use a specific Claude model instead of the default',
			},
			{
				displayName: 'Model',
				name: 'model',
				type: 'string',
				default: 'sonnet',
				placeholder: 'sonnet · opus · haiku · claude-sonnet-4-6',
				description: 'Model alias or full model ID',
				displayOptions: { show: { useModel: [true] } },
			},

			// ── Effort ────────────────────────────────────────────────────────
			{
				displayName: 'Set Effort Level',
				name: 'useEffort',
				type: 'boolean',
				default: false,
				description: 'Whether to control how much reasoning effort Claude applies',
			},
			{
				displayName: 'Effort',
				name: 'effort',
				type: 'options',
				default: 'medium',
				options: [
					{ name: 'Low', value: 'low', description: 'Fastest, lowest cost' },
					{ name: 'Medium', value: 'medium', description: 'Balanced' },
					{ name: 'High', value: 'high', description: 'More thorough' },
					{ name: 'Extra High', value: 'xhigh', description: 'Deep reasoning' },
					{ name: 'Max', value: 'max', description: 'Maximum reasoning, highest cost' },
				],
				displayOptions: { show: { useEffort: [true] } },
			},

			// ── Max Budget ────────────────────────────────────────────────────
			{
				displayName: 'Cap API Spend',
				name: 'useMaxBudget',
				type: 'boolean',
				default: false,
				description: 'Whether to set a maximum USD spend limit for this run',
			},
			{
				displayName: 'Max Budget (USD)',
				name: 'maxBudget',
				type: 'number',
				default: 1,
				typeOptions: { minValue: 0.01, numberPrecision: 4 },
				description: 'Claude Code will stop and exit if this spend limit is reached',
				displayOptions: { show: { useMaxBudget: [true] } },
			},

			// ── JSON Output ───────────────────────────────────────────────────
			{
				displayName: 'JSON Output Mode',
				name: 'useJsonOutput',
				type: 'boolean',
				default: false,
				description: 'Whether to request structured JSON output. Adds cost/duration metadata to the result.',
			},

			// ── JSON Schema ───────────────────────────────────────────────────
			{
				displayName: 'Enforce JSON Schema',
				name: 'useJsonSchema',
				type: 'boolean',
				default: false,
				description: 'Whether to validate and shape the output against a JSON Schema. Automatically enables JSON output mode.',
			},
			{
				displayName: 'JSON Schema',
				name: 'jsonSchema',
				type: 'string',
				typeOptions: { rows: 4 },
				default: '',
				placeholder: '{"type":"object","properties":{"summary":{"type":"string"}},"required":["summary"]}',
				description: 'JSON Schema the output must conform to',
				displayOptions: { show: { useJsonSchema: [true] } },
			},

			// ── Append System Prompt ──────────────────────────────────────────
			{
				displayName: 'Add System Instructions',
				name: 'useAppendSystemPrompt',
				type: 'boolean',
				default: false,
				description: 'Whether to append extra instructions to the default system prompt',
			},
			{
				displayName: 'System Instructions',
				name: 'appendSystemPrompt',
				type: 'string',
				typeOptions: { rows: 3 },
				default: '',
				placeholder: 'Always respond in JSON. Follow the project coding standards in CONTRIBUTING.md.',
				displayOptions: { show: { useAppendSystemPrompt: [true] } },
			},

			// ── Allowed Tools ─────────────────────────────────────────────────
			{
				displayName: 'Restrict Allowed Tools',
				name: 'useAllowedTools',
				type: 'boolean',
				default: false,
				description: 'Whether to limit which tools Claude is allowed to use',
			},
			{
				displayName: 'Allowed Tools',
				name: 'allowedTools',
				type: 'string',
				default: '',
				placeholder: 'Bash,Read,Edit,Write',
				description: 'Comma-separated list of tools Claude may use. Use Bash(git *) syntax for pattern matching.',
				displayOptions: { show: { useAllowedTools: [true] } },
			},

			// ── Disallowed Tools ──────────────────────────────────────────────
			{
				displayName: 'Block Specific Tools',
				name: 'useDisallowedTools',
				type: 'boolean',
				default: false,
				description: 'Whether to block specific tools while allowing everything else',
			},
			{
				displayName: 'Disallowed Tools',
				name: 'disallowedTools',
				type: 'string',
				default: '',
				placeholder: 'Bash,WebSearch',
				description: 'Comma-separated list of tools Claude is not allowed to use',
				displayOptions: { show: { useDisallowedTools: [true] } },
			},

			// ── Add Directories ───────────────────────────────────────────────
			{
				displayName: 'Add Extra Directories',
				name: 'useAddDir',
				type: 'boolean',
				default: false,
				description: 'Whether to grant Claude access to directories outside the working directory',
			},
			{
				displayName: 'Extra Directories',
				name: 'addDir',
				type: 'string',
				default: '',
				placeholder: '/path/to/shared-lib /path/to/docs',
				description: 'Space-separated list of additional directories Claude can read and write',
				displayOptions: { show: { useAddDir: [true] } },
			},

			// ── Fallback Model ────────────────────────────────────────────────
			{
				displayName: 'Enable Fallback Model',
				name: 'useFallbackModel',
				type: 'boolean',
				default: false,
				description: 'Whether to automatically switch to a fallback model when the primary is overloaded',
			},
			{
				displayName: 'Fallback Model',
				name: 'fallbackModel',
				type: 'string',
				default: 'haiku',
				placeholder: 'haiku · sonnet',
				description: 'Model to fall back to when the primary model is unavailable',
				displayOptions: { show: { useFallbackModel: [true] } },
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

				const args: string[] = ['--print', '--dangerously-skip-permissions'];

				// Model
				if (this.getNodeParameter('useModel', i) as boolean) {
					const model = this.getNodeParameter('model', i) as string;
					if (model) args.push('--model', model);
				}

				// Effort
				if (this.getNodeParameter('useEffort', i) as boolean) {
					args.push('--effort', this.getNodeParameter('effort', i) as string);
				}

				// Max Budget
				if (this.getNodeParameter('useMaxBudget', i) as boolean) {
					args.push('--max-budget-usd', String(this.getNodeParameter('maxBudget', i)));
				}

				// JSON output / schema — schema implies json output
				const useJsonOutput = this.getNodeParameter('useJsonOutput', i) as boolean;
				const useJsonSchema = this.getNodeParameter('useJsonSchema', i) as boolean;
				const wantJson = useJsonOutput || useJsonSchema;
				if (wantJson) args.push('--output-format', 'json');

				if (useJsonSchema) {
					const jsonSchema = this.getNodeParameter('jsonSchema', i) as string;
					if (jsonSchema) args.push('--json-schema', jsonSchema);
				}

				// Append system prompt
				if (this.getNodeParameter('useAppendSystemPrompt', i) as boolean) {
					const extra = this.getNodeParameter('appendSystemPrompt', i) as string;
					if (extra) args.push('--append-system-prompt', extra);
				}

				// Allowed tools
				if (this.getNodeParameter('useAllowedTools', i) as boolean) {
					const tools = this.getNodeParameter('allowedTools', i) as string;
					if (tools) args.push('--allowedTools', ...splitTools(tools));
				}

				// Disallowed tools
				if (this.getNodeParameter('useDisallowedTools', i) as boolean) {
					const tools = this.getNodeParameter('disallowedTools', i) as string;
					if (tools) args.push('--disallowedTools', ...splitTools(tools));
				}

				// Extra directories
				if (this.getNodeParameter('useAddDir', i) as boolean) {
					const dirs = this.getNodeParameter('addDir', i) as string;
					if (dirs) args.push('--add-dir', ...splitPaths(dirs));
				}

				// Fallback model
				if (this.getNodeParameter('useFallbackModel', i) as boolean) {
					const fallback = this.getNodeParameter('fallbackModel', i) as string;
					if (fallback) args.push('--fallback-model', fallback);
				}

				args.push(prompt);

				const result = await runClaude(args, workingDirectory || undefined, timeout * 1000);

				const json: IDataObject = buildOutput(result, prompt, wantJson, useJsonSchema, includeStderr);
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

function buildOutput(
	result: ClaudeResult,
	prompt: string,
	wantJson: boolean,
	useJsonSchema: boolean,
	includeStderr: boolean,
): IDataObject {
	let output: unknown = result.stdout.trim();
	const meta: IDataObject = {};

	if (wantJson && result.stdout.trim()) {
		try {
			const parsed = JSON.parse(result.stdout.trim()) as ClaudeJsonOutput;
			if (parsed.cost_usd !== undefined) meta.costUsd = parsed.cost_usd;
			if (parsed.duration_ms !== undefined) meta.durationMs = parsed.duration_ms;
			if (parsed.num_turns !== undefined) meta.numTurns = parsed.num_turns;
			if (parsed.session_id !== undefined) meta.sessionId = parsed.session_id;

			const raw = parsed.result ?? result.stdout.trim();
			if (useJsonSchema) {
				try {
					output = JSON.parse(raw);
				} catch {
					output = raw;
				}
			} else {
				output = raw;
			}
		} catch {
			// stdout wasn't valid JSON — return as-is
		}
	}

	const json: IDataObject = { output: output as IDataObject, ...meta, exitCode: result.exitCode, prompt };
	if (includeStderr && result.stderr) json.stderr = result.stderr.trim();
	return json;
}

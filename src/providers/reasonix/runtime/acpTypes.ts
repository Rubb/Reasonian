/**
 * ACP v1 Protocol Types (Agent Client Protocol)
 *
 * Mirrors the protocol definition in DeepSeek-Reasonix/internal/acp/protocol.go
 * Protocol Version: 1
 * Transport: JSON-RPC 2.0 over stdio NDJSON
 */

// ---------------------------------------------------------------------------
// JSON-RPC 2.0 base types
// ---------------------------------------------------------------------------

export interface JsonRpcRequest {
	jsonrpc: "2.0";
	id: string | number;
	method: string;
	params?: unknown;
}

export interface JsonRpcResponse {
	jsonrpc: "2.0";
	id: string | number;
	result?: unknown;
	error?: JsonRpcError;
}

export interface JsonRpcError {
	code: number;
	message: string;
	data?: unknown;
}

export interface JsonRpcNotification {
	jsonrpc: "2.0";
	method: string;
	params?: unknown;
}

// JSON-RPC 2.0 error codes (subset used on the wire)
export const ACP_ERR_PARSE = -32700;
export const ACP_ERR_INVALID_REQUEST = -32600;
export const ACP_ERR_METHOD_NOT_FOUND = -32601;
export const ACP_ERR_INVALID_PARAMS = -32602;
export const ACP_ERR_INTERNAL = -32603;

// ---------------------------------------------------------------------------
// initialize
// ---------------------------------------------------------------------------

export const ACP_PROTOCOL_VERSION = 1;

export interface AcpInitializeParams {
	protocolVersion: number;
	clientInfo?: AcpImplementation;
	clientCapabilities?: AcpClientCapabilities;
}

export interface AcpClientCapabilities {
	fs?: AcpFsCapabilities;
	terminal?: boolean;
}

export interface AcpFsCapabilities {
	readTextFile?: boolean;
	writeTextFile?: boolean;
}

export interface AcpImplementation {
	name: string;
	title?: string;
	version?: string;
}

export interface AcpInitializeResult {
	protocolVersion: number;
	agentCapabilities: AcpAgentCapabilities;
	agentInfo: AcpImplementation;
	authMethods: AcpAuthMethod[];
}

export interface AcpAgentCapabilities {
	loadSession: boolean;
	sessionCapabilities?: AcpSessionCapabilities;
	promptCapabilities: AcpPromptCapabilities;
	mcpCapabilities: AcpMcpCapabilities;
}

export interface AcpSessionCapabilities {
	list?: Record<string, never>;
	resume?: Record<string, never>;
	close?: Record<string, never>;
	delete?: Record<string, never>;
}

export interface AcpPromptCapabilities {
	image: boolean;
	audio: boolean;
	embeddedContext: boolean;
}

export interface AcpMcpCapabilities {
	http: boolean;
	sse: boolean;
}

export interface AcpAuthMethod {
	id: string;
	name: string;
	description?: string;
	type?: string;
	args?: string[];
	env?: Record<string, string>;
}

// ---------------------------------------------------------------------------
// session/new
// ---------------------------------------------------------------------------

export interface AcpSessionNewParams {
	cwd?: string;
	mcpServers?: AcpMcpServerSpec[];
}

export interface AcpMcpServerSpec {
	name: string;
	type?: string;
	command?: string;
	args?: string[];
	env?: Record<string, string>;
	url?: string;
	headers?: Record<string, string>;
}

export interface AcpSessionNewResult {
	sessionId: string;
	models?: AcpSessionModelState;
	modes?: AcpSessionModeState;
	configOptions?: AcpSessionConfigOption[];
}

// ---------------------------------------------------------------------------
// session modes
// ---------------------------------------------------------------------------

export interface AcpSessionMode {
	id: string;
	name: string;
	description?: string;
}

export interface AcpSessionModeState {
	currentModeId: string;
	availableModes: AcpSessionMode[];
}

export interface AcpModelInfo {
	modelId: string;
	name: string;
	description?: string;
}

export interface AcpSessionModelState {
	availableModels: AcpModelInfo[];
	currentModelId: string;
}

export interface AcpSessionConfigOption {
	id: string;
	name: string;
	description?: string;
	category?: string;
	type: string;
	currentValue: string;
	options: AcpSessionConfigSelectOption[];
}

export interface AcpSessionConfigSelectOption {
	value: string;
	name: string;
	description?: string;
}

// ---------------------------------------------------------------------------
// session/load
// ---------------------------------------------------------------------------

export interface AcpSessionLoadParams {
	sessionId: string;
	cwd?: string;
	mcpServers?: AcpMcpServerSpec[];
}

export interface AcpSessionLoadResult {
	models?: AcpSessionModelState;
	modes?: AcpSessionModeState;
	configOptions?: AcpSessionConfigOption[];
}

// ---------------------------------------------------------------------------
// session/prompt (send a turn)
// ---------------------------------------------------------------------------

export interface AcpContentBlock {
	type: string;
	text?: string;
	resource?: AcpResourceContents;
	mimeType?: string;
	data?: string;
}

export interface AcpResourceContents {
	uri: string;
	mimeType?: string;
	text?: string;
}

export interface AcpSessionPromptParams {
	sessionId: string;
	prompt: AcpContentBlock[];
}

export type AcpStopReason = "end_turn" | "cancelled" | "error";

export interface AcpSessionPromptResult {
	stopReason: AcpStopReason;
	transcriptPath?: string | null;
}

// ---------------------------------------------------------------------------
// session/close
// ---------------------------------------------------------------------------

export interface AcpSessionCloseParams {
	sessionId: string;
}

export type AcpSessionCloseResult = {};

// ---------------------------------------------------------------------------
// session/update (agent → client notifications)
// ---------------------------------------------------------------------------

/** An event that arrives as a session/update notification (has sessionUpdate field) */
export type AcpSessionUpdateVariant =
	| AcpAssistantMessageChunk
	| AcpToolCallAnnouncement
	| AcpToolCallUpdate
	| AcpSessionStatusUpdate
	| AcpAvailableCommandsUpdate
	| AcpConfigOptionUpdate
	| AcpPlanUpdate
	| AcpCurrentModeUpdate;

/** A JSON-RPC request from the agent to the client (uses method field) */
export type AcpAgentRequest =
	| AcpPermissionRequest
	| AcpFsReadRequest
	| AcpFsWriteRequest
	| AcpTerminalCreateRequest;

/** Agent is producing a text/thinking chunk */
export interface AcpAssistantMessageChunk {
	sessionUpdate: "agent_message_chunk" | "agent_thought_chunk";
	content: AcpContentBlock;
	metadata?: {
		error?: {
			name: string;
			message: string;
		};
	};
}

/** Agent announces a tool call */
export interface AcpToolCallAnnouncement {
	sessionUpdate: "tool_call";
	toolCallId: string;
	title?: string;
	kind?: string;
	status?: string;
	rawInput?: unknown;
	locations?: AcpToolCallLocation[];
}

export interface AcpToolCallLocation {
	path: string;
	line?: number;
}

/** Agent reports tool call result (status + content) */
export interface AcpToolCallUpdate {
	sessionUpdate: "tool_call_update";
	toolCallId: string;
	status?: string;
	content?: AcpToolResultContent[];
}

export interface AcpToolResultContent {
	type: string;
	content: AcpContentBlock;
}

/** Agent reports status update (thinking, completing, etc.) */
export interface AcpSessionStatusUpdate {
	sessionUpdate: "status_update";
	status: string;
	message?: string;
}

/** Agent requests permission from user */
export interface AcpPermissionRequest {
	method: "session/request_permission";
	params: AcpPermissionRequestParams;
}

export interface AcpPermissionRequestParams {
	sessionId: string;
	toolCall: AcpPermissionToolCall;
	options: AcpPermissionOption[];
}

export interface AcpPermissionToolCall {
	toolCallId: string;
	title?: string;
	kind?: string;
	status?: string;
	content?: AcpToolResultContent[];
	rawInput?: unknown;
}

export interface AcpPermissionOption {
	optionId: string;
	name: string;
	kind: "allow_once" | "allow_always" | "reject_once" | "reject_always";
}

/** Agent requests client-side file read */
export interface AcpFsReadRequest {
	method: "fs/read_text_file";
	params: AcpFsReadTextFileParams;
}

export interface AcpFsReadTextFileParams {
	sessionId: string;
	path: string;
	line?: number;
	limit?: number;
}

/** Agent requests client-side file write */
export interface AcpFsWriteRequest {
	method: "fs/write_text_file";
	params: AcpFsWriteTextFileParams;
}

export interface AcpFsWriteTextFileParams {
	sessionId: string;
	path: string;
	content: string;
}

/** Agent requests a client-owned terminal */
export interface AcpTerminalCreateRequest {
	method: "terminal/create";
	params: AcpTerminalCreateParams;
}

export interface AcpTerminalCreateParams {
	sessionId: string;
	command: string;
	args?: string[];
	cwd?: string;
	outputByteLimit?: number;
}

/** Agent advertises available slash commands */
export interface AcpAvailableCommandsUpdate {
	sessionUpdate: "available_commands";
	availableCommands: AcpAvailableCommand[];
}

export interface AcpAvailableCommand {
	name: string;
	description: string;
	input?: { hint: string };
}

/** Agent reports updated session config */
export interface AcpConfigOptionUpdate {
	sessionUpdate: "config_option";
	configOptions: AcpSessionConfigOption[];
}

/** Agent sends/replaces plan */
export interface AcpPlanUpdate {
	sessionUpdate: "plan";
	entries: AcpPlanEntry[];
}

export interface AcpPlanEntry {
	content: string;
	priority: string;
	status: string;
}

/** Agent reports mode switch */
export interface AcpCurrentModeUpdate {
	sessionUpdate: "current_mode";
	currentModeId: string;
}

// ---------------------------------------------------------------------------
// session/cancel (client → agent notification)
// ---------------------------------------------------------------------------

export interface AcpSessionCancelParams {
	sessionId: string;
}

// ---------------------------------------------------------------------------
// Helper: check if a message is a session update notification
// ---------------------------------------------------------------------------

/**
 * Type guard — does this notification look like a session/update event?
 */
export function isSessionUpdateNotification(
	msg: unknown,
): msg is AcpSessionUpdateVariant {
	return (
		typeof msg === "object" &&
		msg !== null &&
		"sessionUpdate" in msg &&
		typeof (msg as AcpSessionUpdateVariant).sessionUpdate === "string"
	);
}

/**
 * Type guard — does this look like an agent-to-client request?
 */
export function isAgentRequest(msg: unknown): msg is AcpAgentRequest {
	return (
		typeof msg === "object" &&
		msg !== null &&
		"method" in msg &&
		typeof (msg as AcpAgentRequest & { method: string }).method === "string"
	);
}

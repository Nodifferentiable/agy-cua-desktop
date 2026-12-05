export type JsonRpcId = string | number | null;

export interface JsonRpcRequest {
  jsonrpc?: string;
  id?: JsonRpcId;
  method?: string;
  params?: Record<string, unknown>;
}

export interface JsonRpcResponse {
  jsonrpc: "2.0";
  id: JsonRpcId;
  result?: unknown;
  error?: {
    code: number;
    message: string;
    data?: unknown;
  };
}

export interface JsonRpcNotification {
  jsonrpc: "2.0";
  method: string;
  params?: Record<string, unknown>;
}

export interface McpToolDefinition {
  name: string;
  title?: string;
  description: string;
  inputSchema: Record<string, unknown>;
  annotations?: Record<string, unknown>;
}

export interface McpTextContent {
  type: "text";
  text: string;
}

export interface McpImageContent {
  type: "image";
  data: string;
  mimeType: string;
}

export type McpContentBlock =
  | McpTextContent
  | McpImageContent
  | { type: string; [key: string]: unknown };

export interface McpToolCallResult {
  content: McpContentBlock[];
  structuredContent?: Record<string, unknown>;
  isError?: boolean;
}

export interface DriverBinaryInfo {
  found: boolean;
  path: string | null;
  source: string;
  version: string | null;
  checkedPaths: string[];
}

export interface DriverRuntimeProbe {
  daemonStatus: string | null;
  autostartStatus: string | null;
  permissionsStatus: string | null;
}

export type PolicyMode = "smart" | "strict-background" | "unrestricted";
export type TargetProtection = "none" | "self" | "vault";

export interface TrackedWindowInfo {
  pid: number;
  windowId?: number;
  appName: string;
  title: string;
  protection: TargetProtection;
}

export interface DesktopPolicyConfig {
  policyMode: PolicyMode;
  allowForeground: boolean;
  enableBrowserTools: boolean;
  exposeAllTools: boolean;
  textOnly: boolean;
  maxTextBytes: number;
  collisionCheckMs: number;
  socket: string | null;
  driverBin: string | null;
  configPath: string | null;
  configLoaded: boolean;
}

export type CallPolicyCheckResult =
  | {
      ok: true;
      sanitizedArgs: Record<string, unknown>;
      requiresCollisionCheck?: boolean;
      targetPids?: number[];
      resolvedTargetLabel?: string;
    }
  | {
      ok: false;
      code: string;
      error: string;
    };

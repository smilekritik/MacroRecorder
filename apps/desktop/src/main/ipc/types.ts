/**
 * Strongly-typed request, response, and handler contracts for Electron Main IPC.
 * Fully compatible with @macro-recorder/contracts.
 */

import type * as Wire from '../../shared/ipc-contracts.js';
import type {
  GamepadPadReading,
} from '../../shared/ipc-contracts.js';
import type { WebContents } from 'electron';
import type { IpcChannelName, IpcEventChannel } from './channels.js';

// ============================================================================
// Error Codes & Envelopes
// ============================================================================

export const IpcErrorCode = {
  INVALID_ARGUMENT: 'INVALID_ARGUMENT',
  NOT_FOUND: 'NOT_FOUND',
  ALREADY_EXISTS: 'ALREADY_EXISTS',
  PERMISSION_DENIED: 'PERMISSION_DENIED',
  RESOURCE_EXHAUSTED: 'RESOURCE_EXHAUSTED',
  FAILED_PRECONDITION: 'FAILED_PRECONDITION',
  ABORTED: 'ABORTED',
  CANCELLED: 'CANCELLED',
  UNAVAILABLE: 'UNAVAILABLE',
  INTERNAL: 'INTERNAL',
  UNSUPPORTED_VERSION: 'UNSUPPORTED_VERSION',
  CHECKSUM_MISMATCH: 'CHECKSUM_MISMATCH',
  CORRUPT_DATA: 'CORRUPT_DATA',
  HOTKEY_CONFLICT: 'HOTKEY_CONFLICT',
  RECURSION_LIMIT_EXCEEDED: 'RECURSION_LIMIT_EXCEEDED',
  CYCLE_DETECTED: 'CYCLE_DETECTED',
  DRIVER_NOT_FOUND: 'DRIVER_NOT_FOUND',
  NATIVE_HOOK_ERROR: 'NATIVE_HOOK_ERROR',
  WINDOW_NOT_FOUND: 'WINDOW_NOT_FOUND',
} as const;

export type IpcErrorCode = (typeof IpcErrorCode)[keyof typeof IpcErrorCode];

export interface AppError {
  readonly code: IpcErrorCode;
  readonly message: string;
  readonly details?: Readonly<Record<string, unknown>> | undefined;
  readonly stack?: string | undefined;
}

export class MacroRecorderIpcError extends Error implements AppError {
  public readonly code: IpcErrorCode;
  public readonly details?: Readonly<Record<string, unknown>> | undefined;

  constructor(code: IpcErrorCode, message: string, details?: Readonly<Record<string, unknown>>) {
    super(message);
    this.name = 'MacroRecorderIpcError';
    this.code = code;
    this.details = details;
  }
}

export type IpcResult<T> =
  | {
      readonly success: true;
      readonly data: T;
      readonly requestId: string;
      readonly error?: undefined;
    }
  | {
      readonly success: false;
      readonly error: AppError;
      readonly requestId: string;
      readonly data?: undefined;
    };

// ============================================================================
// Domain Entities
// ============================================================================

export type EngineState = 'Idle' | 'Countdown' | 'Recording' | 'Saving' | 'Playing' | 'Paused' | 'Stopping';
export interface MacroEvent {
  readonly id?: string | undefined;
  readonly type?: string | undefined;
  readonly eventType: string;
  readonly timeMicroseconds: number;
  readonly durationMicroseconds?: number | undefined;
  readonly [key: string]: unknown;
}

export interface MacroDefinition {
  readonly schemaVersion: number;
  readonly id: string;
  readonly name: string;
  readonly description?: string | undefined;
  readonly folderRelativePath?: string | undefined;
  readonly events: readonly MacroEvent[];
  readonly [key: string]: unknown;
}

export interface OpenWindowInfo {
  readonly handle: number;
  readonly title: string;
  readonly processName: string;
  readonly processId: number;
  readonly className?: string | undefined;
}

export interface WindowInspectionSnapshot {
  readonly handle: number;
  readonly title: string;
  readonly processName: string;
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly [key: string]: unknown;
}

export interface PlaybackStatusChangedEvent extends PlaybackGetStatusResponse {
  readonly macroName?: string | undefined;
  readonly currentActionIndex?: number | undefined;
  readonly totalActions?: number | undefined;
}

export interface HotkeyTriggeredEvent {
  readonly id: number;
  readonly key: string;
}

export interface WindowStateChangedEvent {
  readonly windowId: string;
  readonly state: string;
}

export interface IpcEventMap {
  readonly 'playback:status-changed': PlaybackStatusChangedEvent;
  readonly 'recording:event': MacroEvent;
  readonly 'recording:state-changed': EngineState;
  readonly 'hotkey:triggered': HotkeyTriggeredEvent;
  readonly 'gamepad:state-changed': readonly GamepadPadReading[];
  readonly 'window:state-changed': WindowStateChangedEvent;
  readonly 'overlay:changed': unknown;
  readonly 'overlay:state': unknown;
  readonly 'library:changed': unknown;
}

export type IpcEventPayloadFor<C extends IpcEventChannel> = IpcEventMap[C];

export type * from '../../shared/ipc-contracts.js';

export type MacroImportResult = Wire.MacroImportResult<MacroDefinition>;
export type PlaybackStartRequest = Wire.PlaybackStartRequest<MacroDefinition>;
export type StorageSaveMacroRequest = Wire.StorageSaveMacroRequest<MacroDefinition>;
export type OverlayUpdateRequest = Wire.OverlayUpdateRequest<EngineState>;
export type IpcSubscriptionRequest = Wire.IpcSubscriptionRequest<IpcEventChannel>;
export type PlaybackGetStatusResponse = Wire.PlaybackGetStatusResponse<EngineState>;
export type RecordingStopResponse = Wire.RecordingStopResponse<MacroDefinition>;
export type StorageLoadLibraryResponse = Wire.StorageLoadLibraryResponse<MacroDefinition>;
export type StorageImportMacroResponse = Wire.StorageImportMacroResponse<MacroDefinition>;
export type WindowsGetOpenResponse = Wire.WindowsGetOpenResponse<OpenWindowInfo>;
export type WindowsInspectResponse = Wire.WindowsInspectResponse<WindowInspectionSnapshot>;

export type IpcContractMap = Wire.IpcContractMap<{
  macro: MacroDefinition;
  state: EngineState;
  window: OpenWindowInfo;
  snapshot: WindowInspectionSnapshot;
  eventChannel: IpcEventChannel;
}>;

export type IpcRequestFor<C extends IpcChannelName> = IpcContractMap[C]['request'];
export type IpcResponseFor<C extends IpcChannelName> = IpcContractMap[C]['response'];

export interface IpcHandlerContext {
  readonly senderWebContentsId: number;
  readonly senderWebContents: WebContents;
  readonly senderProcessId?: number | undefined;
  readonly senderFrameUrl: string;
  readonly signal: AbortSignal;
}

export type IpcHandler<C extends IpcChannelName> = (
  request: IpcRequestFor<C>,
  context: IpcHandlerContext,
) => Promise<IpcResponseFor<C>> | IpcResponseFor<C>;

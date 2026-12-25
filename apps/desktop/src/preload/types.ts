/**
 * Strongly typed contracts and capability interfaces for Electron preload bridge.
 * Designed to strictly prevent generic/arbitrary channel bridges while offering narrow,
 * domain-specific capability APIs to the unprivileged renderer.
 */

import type * as Wire from '../shared/ipc-contracts.js';
import type {
  AppPreferences,
  EmergencyStopResponse,
  GamepadGetReadingsResponse,
  GamepadInstallDriverResponse,
  GamepadPadReading,
  GamepadSetHidingResponse,
  IpcCancelResponse,
  LibraryBackupMode,
  MacroExportFormat,
  OverlayClearResponse,
  OverlayCountdownResponse,
  OverlaySetPlacementResponse,
  OverlayUpdateResponse,
  PixelCaptureResponse,
  PlaybackPauseResponse,
  PlaybackResumeResponse,
  PlaybackStartResponse,
  PlaybackStopResponse,
  PreferencesLoadResponse,
  PreferencesResetResponse,
  PreferencesSaveResponse,
  RecordingChoice,
  RecordingOptions,
  RecordingPauseResponse,
  RecordingResumeResponse,
  RecordingStartResponse,
  StorageClearRunHistoryResponse,
  StorageCreateFolderResponse,
  StorageDeleteFolderResponse,
  StorageDeleteMacroResponse,
  StorageExportBackupResponse,
  StorageExportDiagnosticsResponse,
  StorageExportMacroResponse,
  StorageLoadRunHistoryResponse,
  StorageMoveFolderResponse,
  StorageMoveMacroResponse,
  StorageRestoreBackupResponse,
  StorageRestoreFolderResponse,
  StorageRestoreMacroResponse,
  StorageSaveMacroResponse,
  WindowsActivateResponse,
  WindowsCloseResponse,
  WindowsMinimizeMainResponse,
  WindowsOpenResponse,
  WindowsRestoreMainResponse,
} from '../shared/ipc-contracts.js';
import type { IpcChannelName, IpcEventChannel } from './channels.js';

// ============================================================================
// Error and Result Envelopes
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
// Domain Primitive and Enum Types
// ============================================================================

export type EngineState = 'Idle' | 'Recording' | 'Playing' | 'Paused' | 'Stopping';
export type MouseButton = 'None' | 'Left' | 'Right' | 'Middle' | 'XButton1' | 'XButton2';

export interface MacroEvent {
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
}

export interface WindowInspectionSnapshot {
  readonly handle: number;
  readonly title: string;
  readonly processName: string;
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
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

export type * from '../shared/ipc-contracts.js';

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

// ============================================================================
// Narrow Capability Interfaces (: No generic invoke, execute, or fs)
// ============================================================================

export type Unsubscribe = () => void;

export interface LibraryCapability {
  loadLibrary(): Promise<IpcResult<StorageLoadLibraryResponse>>;
  saveMacro(macro: MacroDefinition, touchModified?: boolean): Promise<IpcResult<StorageSaveMacroResponse>>;
  deleteMacro(macroId: string): Promise<IpcResult<StorageDeleteMacroResponse>>;
  restoreMacro(token: string, folderRelativePath: string, macroName: string): Promise<IpcResult<StorageRestoreMacroResponse>>;
  moveMacro(macroId: string, folderRelativePath: string): Promise<IpcResult<StorageMoveMacroResponse>>;
  createFolder(folderRelativePath: string): Promise<IpcResult<StorageCreateFolderResponse>>;
  deleteFolder(folderRelativePath: string): Promise<IpcResult<StorageDeleteFolderResponse>>;
  restoreFolder(token: string, folderRelativePath: string): Promise<IpcResult<StorageRestoreFolderResponse>>;
  moveFolder(sourceRelativePath: string, targetRelativePath: string): Promise<IpcResult<StorageMoveFolderResponse>>;
  loadRunHistory(): Promise<IpcResult<StorageLoadRunHistoryResponse>>;
  clearRunHistory(): Promise<IpcResult<StorageClearRunHistoryResponse>>;
}

export interface RecordingCapability {
  start(options?: Partial<RecordingOptions>, countdownSeconds?: number, choice?: RecordingChoice, macroId?: string, insertAtMicroseconds?: number): Promise<IpcResult<RecordingStartResponse>>;
  pause(): Promise<IpcResult<RecordingPauseResponse>>;
  resume(): Promise<IpcResult<RecordingResumeResponse>>;
  stop(): Promise<IpcResult<RecordingStopResponse>>;
  onEvent(callback: (event: MacroEvent) => void): Unsubscribe;
  onStateChanged(callback: (state: EngineState) => void): Unsubscribe;
}

export interface PlaybackCapability {
  start(params?: { macroId?: string; macro?: MacroDefinition; speed?: number; targetWindowHandle?: number }): Promise<IpcResult<PlaybackStartResponse>>;
  pause(): Promise<IpcResult<PlaybackPauseResponse>>;
  resume(): Promise<IpcResult<PlaybackResumeResponse>>;
  stop(reason?: string): Promise<IpcResult<PlaybackStopResponse>>;
  getStatus(): Promise<IpcResult<PlaybackGetStatusResponse>>;
  emergencyStop(reason?: string): Promise<IpcResult<EmergencyStopResponse>>;
  onStatusChanged(callback: (status: PlaybackStatusChangedEvent) => void): Unsubscribe;
}

export interface HotkeysCapability {
  onTriggered(callback: (info: HotkeyTriggeredEvent) => void): Unsubscribe;
}

export interface WindowsCapability {
  getOpen(excludedProcessId?: number): Promise<IpcResult<WindowsGetOpenResponse>>;
  inspect(followMouse: boolean, selfHandle?: number, ownerHandle?: number): Promise<IpcResult<WindowsInspectResponse>>;
  activate(processName: string, windowTitle: string): Promise<IpcResult<WindowsActivateResponse>>;
  open(windowId: string, params?: Readonly<Record<string, unknown>>): Promise<IpcResult<WindowsOpenResponse>>;
  close(windowId: string): Promise<IpcResult<WindowsCloseResponse>>;
  minimizeMain(): Promise<IpcResult<WindowsMinimizeMainResponse>>;
  restoreMain(): Promise<IpcResult<WindowsRestoreMainResponse>>;
  onWindowStateChanged(callback: (info: WindowStateChangedEvent) => void): Unsubscribe;
}

export interface PixelsCapability {
  capture(x: number, y: number): Promise<IpcResult<PixelCaptureResponse>>;
}

export interface GamepadsCapability {
  getReadings(): Promise<IpcResult<GamepadGetReadingsResponse>>;
  installDriver(driver: 'ViGEmBus' | 'HidHide'): Promise<IpcResult<GamepadInstallDriverResponse>>;
  setHiding(hide: boolean): Promise<IpcResult<GamepadSetHidingResponse>>;
  onStateChanged(callback: (readings: readonly GamepadPadReading[]) => void): Unsubscribe;
}

export interface OverlaysCapability {
  update(params: {
    macroId: string;
    state: EngineState;
    macroName: string;
    playbackSpeed?: number;
    [key: string]: unknown;
  }): Promise<IpcResult<OverlayUpdateResponse>>;
  countdown(seconds: number): Promise<IpcResult<OverlayCountdownResponse>>;
  clear(): Promise<IpcResult<OverlayClearResponse>>;
  setPlacement(infoX: number, infoY: number, annotationX: number, annotationY: number): Promise<IpcResult<OverlaySetPlacementResponse>>;
}

export interface SettingsCapability {
  load(): Promise<IpcResult<PreferencesLoadResponse>>;
  save(preferences: Partial<AppPreferences>): Promise<IpcResult<PreferencesSaveResponse>>;
  reset(): Promise<IpcResult<PreferencesResetResponse>>;
}

export interface ImportsCapability {
  importMacro(sourcePath: string, targetFolderRelativePath?: string): Promise<IpcResult<StorageImportMacroResponse>>;
  restoreBackup(sourcePath: string, mode: LibraryBackupMode): Promise<IpcResult<StorageRestoreBackupResponse>>;
}

export interface ExportsCapability {
  exportMacro(macroId: string, format: MacroExportFormat, destinationPath: string): Promise<IpcResult<StorageExportMacroResponse>>;
  exportBackup(destinationPath: string, includesSettings: boolean): Promise<IpcResult<StorageExportBackupResponse>>;
  exportDiagnostics(format: MacroExportFormat, destinationPath: string): Promise<IpcResult<StorageExportDiagnosticsResponse>>;
}

export interface DiagnosticsCapability {
  exportDiagnostics(format: MacroExportFormat, destinationPath: string): Promise<IpcResult<StorageExportDiagnosticsResponse>>;
  loadRunHistory(): Promise<IpcResult<StorageLoadRunHistoryResponse>>;
  clearRunHistory(): Promise<IpcResult<StorageClearRunHistoryResponse>>;
}

export interface CancellationCapability {
  cancel(targetRequestId: string, reason?: string): Promise<IpcResult<IpcCancelResponse>>;
  cancelIpc(cancellationToken: string): Promise<void>;
}

export interface MacroRecorderCapabilities {
  readonly library: LibraryCapability;
  readonly recording: RecordingCapability;
  readonly playback: PlaybackCapability;
  readonly hotkeys: HotkeysCapability;
  readonly windows: WindowsCapability;
  readonly pixels: PixelsCapability;
  readonly gamepads: GamepadsCapability;
  readonly overlays: OverlaysCapability;
  readonly settings: SettingsCapability;
  readonly imports: ImportsCapability;
  readonly exports: ExportsCapability;
  readonly diagnostics: DiagnosticsCapability;
  readonly cancellation: CancellationCapability;
}

/**
 * The standard MacroRecorderApi expected by the React renderer's useApi hook.
 */
export interface MacroRecorderApi extends MacroRecorderCapabilities {
  invoke<C extends IpcChannelName>(
    channel: C,
    request: IpcRequestFor<C>,
  ): Promise<IpcResult<IpcResponseFor<C>>>;
  on<C extends IpcEventChannel>(
    channel: C,
    callback: (event: IpcEventPayloadFor<C>) => void,
  ): Unsubscribe;
  cancelIpc(cancellationToken: string): Promise<void>;
}

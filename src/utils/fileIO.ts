export interface SaveFileResult {
  saved: boolean;
  cancelled: boolean;
  filename: string;
}

interface TauriCoreApi {
  invoke: <T = unknown>(
    cmd: string,
    args?: Record<string, unknown> | Uint8Array | ArrayBuffer
  ) => Promise<T>;
}

interface TauriGlobal {
  core?: TauriCoreApi;
}

function getTauriInvoke(): TauriCoreApi["invoke"] | null {
  if (typeof window === "undefined") return null;
  const tauri = (window as unknown as { __TAURI__?: TauriGlobal }).__TAURI__;
  return typeof tauri?.core?.invoke === "function" ? tauri.core.invoke : null;
}

export function isTauriRuntime(): boolean {
  return getTauriInvoke() !== null;
}

export function triggerBrowserDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}

/**
 * Saves a Blob using the native Tauri Save dialog (rooted in Downloads) when
 * running inside Tauri, or standard browser download otherwise.
 */
export async function saveBlobFile(
  blob: Blob,
  filename: string
): Promise<SaveFileResult> {
  const invoke = getTauriInvoke();
  if (invoke) {
    const chosenPath = await invoke<string | null>("pick_save_path", {
      filename,
    });
    if (!chosenPath) {
      return { saved: false, cancelled: true, filename };
    }
    const bytes = new Uint8Array(await blob.arrayBuffer());
    const savedPath = await invoke<string>("write_export_bytes", bytes);
    const shortName = savedPath.split(/[/\\]/).pop() || filename;
    return { saved: true, cancelled: false, filename: shortName };
  }

  triggerBrowserDownload(blob, filename);
  return { saved: true, cancelled: false, filename };
}

/**
 * Opens a native Tauri Open dialog filtered to .json when running inside Tauri.
 * Returns null if cancelled.
 */
export async function pickJsonProjectFile(): Promise<File | null> {
  const invoke = getTauriInvoke();
  if (!invoke) return null;

  const picked = await invoke<{ name: string; content: string } | null>(
    "pick_open_json"
  );
  if (!picked) return null;

  return new File([picked.content], picked.name, {
    type: "application/json",
  });
}

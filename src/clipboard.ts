// Copy a PNG data URL to the system clipboard from the window.
// Returns false instead of throwing, so a failed copy never hides a saved file.
export async function copyImage(dataUrl: string): Promise<boolean> {
  try {
    const blob = await (await fetch(dataUrl)).blob()
    await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })])
    return true
  } catch {
    return false
  }
}

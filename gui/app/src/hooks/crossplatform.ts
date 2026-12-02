export async function openUrl(url: string) {
  if (window.electronAPI) {
    try {
      await window.electronAPI.openUrl(url);
    } catch (err) {
      console.error('Failed to open URL:', url, err);
    }
  } else {
    window.open(url, '_blank');
  }
}

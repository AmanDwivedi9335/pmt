export async function openDocument(
  api: (path: string) => Promise<any>,
  path: string,
) {
  const result = await api(path);
  if (!result.contentPath) {
    window.open(result.url, "_blank", "noopener,noreferrer");
    return;
  }
  const bytes = await api(result.contentPath);
  const url = URL.createObjectURL(bytes);
  const link = document.createElement("a");
  link.href = url;
  link.download = result.name || "document";
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}

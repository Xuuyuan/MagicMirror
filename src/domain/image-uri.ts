/** 官方裁图接口可能直接返回栅格图片，不接受脚本、SVG 或任意文件地址。 */
export function embeddedImageData(uri: string): { base64: string; extension: string } | undefined {
  const match = /^data:image\/(png|jpe?g|webp|gif);base64,([A-Za-z0-9+/]+={0,2})$/i.exec(uri);
  if (!match || match[2].length % 4 !== 0) return undefined;
  return {
    base64: match[2],
    extension: /^jpe?g$/i.test(match[1]) ? 'jpg' : match[1].toLowerCase(),
  };
}

export function httpImageUrl(uri: string, base?: string): URL | undefined {
  try {
    const url = new URL(uri, base);
    if (['http:', 'https:'].includes(url.protocol) && !url.username && !url.password && !url.port)
      return url;
  } catch {
    // An invalid image address is treated as unavailable.
  }
  return undefined;
}

/** Image session headers are scoped to the HTTPS origin of the report page. */
export function scopedImageHeaders(
  uri: string,
  headers?: Record<string, string>,
): Record<string, string> | undefined {
  const referer = headers?.Referer;
  if (!referer) return undefined;
  const url = httpImageUrl(uri);
  return url?.protocol === 'https:' && url.origin === httpImageUrl(referer)?.origin
    ? headers
    : undefined;
}

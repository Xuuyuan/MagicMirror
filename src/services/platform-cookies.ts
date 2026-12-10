type PlatformCookieContainer = { clearCookies?: (callback: (result: boolean) => void) => void };

/**
 * 清空系统 Cookie 容器。
 *
 * 部分平台（如百分智）的会话 Cookie 只能由系统容器保存，注销后必须清掉，否则会话会留在设备上。
 * 注销可尽力清理，重新认证必须等到原生侧完成清理。
 */
export function clearPlatformCookies(required = false): Promise<void> {
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { Networking } = require('react-native') as { Networking?: PlatformCookieContainer };
    if (!Networking?.clearCookies) {
      if (required) throw new Error('系统 Cookie 容器不可用');
      return Promise.resolve();
    }
    const clear = Networking.clearCookies;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        if (required) reject(new Error('系统 Cookie 清理超时'));
        else resolve();
      }, 1500);
      try {
        clear.call(Networking, () => {
          clearTimeout(timer);
          resolve();
        });
      } catch (error) {
        clearTimeout(timer);
        if (required) reject(error);
        else resolve();
      }
    });
  } catch (error) {
    if (required) return Promise.reject(error);
    return Promise.resolve();
  }
}

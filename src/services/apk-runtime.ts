export async function loadApkRuntime() {
  const [{ File, FileMode, Paths }, { create: createSha256 }, { binary }] = await Promise.all([
    import('expo-file-system'),
    import('node-forge/lib/sha256'),
    import('node-forge/lib/util'),
  ]);
  return { File, FileMode, Paths, createSha256, binary };
}

/**
 * 测试环境替身：expo-crypto 是以 ESM + 原生模块形式发布的，Jest（testEnvironment: node）
 * 既无法直接引入，也没有原生实现。这里提供可预测的随机源和 Node 摘要实现。
 */
const getRandomBytes = (size) =>
  Uint8Array.from({ length: size }, (_, index) => ((index * 7 + 11) % 255) + 1);

const { createHash } = require('node:crypto');
const CryptoDigestAlgorithm = { SHA256: 'sha256' };
const digestStringAsync = async (algorithm, value) =>
  createHash(algorithm).update(value).digest('hex');

module.exports = { getRandomBytes, CryptoDigestAlgorithm, digestStringAsync };

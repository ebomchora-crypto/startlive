/** @type {import('next').NextConfig} */
const nextConfig = {
  // O pacote compartilhado é TypeScript puro (sem build): o Next precisa transpilá-lo.
  transpilePackages: ['@startlive/shared'],
  reactStrictMode: true,
  poweredByHeader: false,
};

export default nextConfig;

/** @type {import('next').NextConfig} */
export default {
  serverExternalPackages: ['mongoose', 'mongodb-memory-server', 'bcryptjs', '@aws-sdk/client-sesv2', '@aws-sdk/client-s3', '@aws-sdk/s3-request-presigner'],
  poweredByHeader: false,
  typescript: { ignoreBuildErrors: false },
};

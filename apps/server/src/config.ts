import { z } from 'zod';

const configSchema = z.object({
  PORT: z.coerce.number().int().positive().default(3000),
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  DB_PATH: z.string().default('./data/xcoffee.db'),
  UPLOAD_DIR: z.string().default('./uploads'),
  ADMIN_DIST_DIR: z.string().default('../admin/dist'),
  PUBLIC_BASE_URL: z.string().default('http://127.0.0.1:3000'),
  JWT_SECRET: z.string().min(16).default('xcoffee-dev-jwt-secret-please-change'),
  PAYMENT_MODE: z.enum(['mock', 'wechat_v3']).default('mock'),
  MOCK_WX_LOGIN: z
    .string()
    .default('true')
    .transform((v) => v === 'true'),
  WECHAT_APP_ID: z.string().default(''),
  WECHAT_APP_SECRET: z.string().default(''),
  WECHAT_SUBSCRIBE_TEMPLATE_ID: z.string().default(''),
  WECHAT_MCH_ID: z.string().default(''),
  WECHAT_MCH_SERIAL_NO: z.string().default(''),
  WECHAT_API_V3_KEY: z.string().default(''),
  WECHAT_PRIVATE_KEY_PEM: z.string().default(''),
  WECHAT_PLATFORM_CERT_PEM: z.string().default(''),
  WECHAT_NOTIFY_URL: z.string().default(''),
});

export type AppConfig = z.infer<typeof configSchema>;

export function loadConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  return configSchema.parse(env);
}

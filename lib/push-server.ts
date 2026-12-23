import webpush from "web-push";

export type VapidConfig = {
  publicKey: string;
  subject: string;
};

export function getVapidConfig(): VapidConfig | null {
  const publicKey = process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY?.trim();
  const privateKey = process.env.VAPID_PRIVATE_KEY?.trim();
  if (!publicKey || !privateKey) return null;
  const subject =
    process.env.VAPID_SUBJECT?.trim() ||
    process.env.NEXT_PUBLIC_APP_URL?.trim() ||
    "https://second-brain-ai-mindlab.vercel.app";
  return { publicKey, subject };
}

export function configureWebPush(): VapidConfig | null {
  const publicKey = process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY?.trim();
  const privateKey = process.env.VAPID_PRIVATE_KEY?.trim();
  const config = getVapidConfig();
  if (!privateKey || !config) return null;
  webpush.setVapidDetails(config.subject, config.publicKey, privateKey);
  return config;
}

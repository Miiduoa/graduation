import type { NextRequest } from 'next/server';
import { handleNativeAssistantV2 } from '@/lib/nuni/nativeAssistantV2';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
type Context = { params: Promise<{ action: string }> };
export async function GET(request: NextRequest, context: Context) {
  return handleNativeAssistantV2(request, (await context.params).action);
}
export const POST = GET;

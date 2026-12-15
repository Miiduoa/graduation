import type { NextRequest } from 'next/server';
import { handleNativeAssistantRun } from '@/lib/nuni/nativeAssistantRuns';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
type Context = { params: Promise<{ action: string }> };
export async function GET(request: NextRequest, context: Context) {
  return handleNativeAssistantRun(request, (await context.params).action);
}
export const POST = GET;

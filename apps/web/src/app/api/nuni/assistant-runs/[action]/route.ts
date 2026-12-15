import type { NextRequest } from 'next/server';
import { handleAssistantRun } from '@/lib/nuni/assistantRuns';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
type Context = { params: Promise<{ action: string }> };
export async function GET(request: NextRequest, context: Context) {
  return handleAssistantRun(request, (await context.params).action);
}
export const POST = GET;

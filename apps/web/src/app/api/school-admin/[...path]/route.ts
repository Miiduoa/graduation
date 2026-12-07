import { NextRequest } from 'next/server';
import { handleSchoolAdmin } from '@/lib/school-admin-gateway';

type Context = { params: Promise<{ path: string[] }> };
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export async function GET(request: NextRequest, context: Context) {
  return handleSchoolAdmin(request, (await context.params).path);
}
export const POST = GET;

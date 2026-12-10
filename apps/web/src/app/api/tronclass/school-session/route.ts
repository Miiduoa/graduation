import type { NextRequest } from 'next/server';
import { handleTronClassSchoolSession } from '@/lib/server/tronClassSchoolSession';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 30;

export async function POST(request: NextRequest) {
  return handleTronClassSchoolSession(request);
}

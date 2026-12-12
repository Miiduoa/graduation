import { getBrowserSupabase } from '@/lib/supabase-browser';

export type CourseSurvey = {
  id: string;
  title: string;
  is_anonymous: boolean;
  open_at: string;
  closes_at: string | null;
};

const COLUMNS = 'id, title, is_anonymous, open_at, closes_at';

export async function listCourseSurveys(courseId: string): Promise<CourseSurvey[]> {
  const supabase = getBrowserSupabase();
  const { data, error } = await supabase
    .from('surveys')
    .select(COLUMNS)
    .eq('course_id', courseId)
    .order('created_at', { ascending: false });
  if (error) throw new Error(error.message);
  return (data ?? []) as CourseSurvey[];
}

/**
 * Creates the survey and returns the row the server stored. Only a returned row
 * counts as a receipt; `created_by` is required by the table.
 */
export async function createCourseSurvey(input: {
  courseId: string;
  title: string;
  isAnonymous: boolean;
}): Promise<CourseSurvey> {
  const supabase = getBrowserSupabase();
  const { data: auth, error: authError } = await supabase.auth.getUser();
  if (authError || !auth.user) throw new Error('請重新登入後再建立問卷。');
  const { data, error } = await supabase
    .from('surveys')
    .insert({
      course_id: input.courseId,
      title: input.title,
      is_anonymous: input.isAnonymous,
      created_by: auth.user.id,
    })
    .select(COLUMNS)
    .single();
  if (error) throw new Error(error.message);
  if (!data) throw new Error('伺服器沒有回傳建立結果。');
  return data as CourseSurvey;
}

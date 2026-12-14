import { PU_TRONCLASS_LOGIN_SCHOOL } from './tronClassLoginSchools';

const schoolOrigin = PU_TRONCLASS_LOGIN_SCHOOL.lmsOrigin;

/** `origin` is the bound school's TronClass address; links default to Providence for older callers. */
export function tcBuildExamViewUrl(courseId: number, examId: number, origin: string = schoolOrigin): string {
  return `${origin}/course/${courseId}/content#/exam/${examId}`;
}

export function tcBuildScoreUrl(courseId: number, origin: string = schoolOrigin): string {
  return `${origin}/course/${courseId}/score#/`;
}

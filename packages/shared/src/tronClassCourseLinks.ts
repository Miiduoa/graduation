const schoolOrigin = 'https://tronclass.pu.edu.tw';

export function tcBuildExamViewUrl(courseId: number, examId: number): string {
  return `${schoolOrigin}/course/${courseId}/content#/exam/${examId}`;
}

export function tcBuildScoreUrl(courseId: number): string {
  return `${schoolOrigin}/course/${courseId}/score#/`;
}

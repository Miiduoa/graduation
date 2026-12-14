import {
  enabledTronClassLoginSchoolIds, getTronClassLoginSchool, type TronClassLoginSchool,
} from '@campus/shared/src/tronClassLoginSchools';

/** 伺服器設定 `TRONCLASS_LOGIN_SCHOOLS` 開放的學校；沒設定時只有靜宜。 */
export function enabledTronClassLoginSchools(): readonly TronClassLoginSchool[] {
  return enabledTronClassLoginSchoolIds(process.env.TRONCLASS_LOGIN_SCHOOLS)
    .map(id => getTronClassLoginSchool(id))
    .filter((school): school is TronClassLoginSchool => school !== null);
}

/** 這間學校在學校清單上、而且伺服器有開放，才回傳學校；`tw-pu` 這類別名視為靜宜。 */
export function enabledTronClassLoginSchool(schoolId: unknown): TronClassLoginSchool | null {
  const school = getTronClassLoginSchool(schoolId);
  return school && enabledTronClassLoginSchools().some(item => item.schoolId === school.schoolId)
    ? school : null;
}

import { registerPersonalImportSyncRoutes, isPersonalImportSyncRoute } from "./personal-import-sync/routes";
import { registerCourseAccessRoutes, isCourseAccessRoute } from "./course-access/routes";
import { registerPublicCafeteriaRoutes, isPublicCafeteriaRoute } from "./public-cafeterias/routes";
import { StaffRoleAdministrationService } from "./accounts/staff-role-administration-service";
import {
  StaffRoleGrantRequestSchema,
  StaffRoleRevokeRequestSchema,
  staffRoleFamilies,
} from "@campus/contracts";
import cors from "@fastify/cors";

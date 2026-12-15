FROM node:22.24.0-bookworm-slim@sha256:bb1bfa8eeb0ecbb463fc52f1b689d147b73f53cc57ab6cf0d22eb27504e27070 AS base
RUN apt-get update \
    && apt-get install -y --no-install-recommends ca-certificates \
    && dpkg --compare-versions "$(dpkg-query -W -f='${Version}' ca-certificates)" ge '20250419~deb12u2' \
    && rm -rf /var/lib/apt/lists/*
ENV NEXT_TELEMETRY_DISABLED=1

FROM base AS build
WORKDIR /build
RUN npm install --global pnpm@10.28.2 --ignore-scripts --no-audit --no-fund
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY patches ./patches
COPY apps/web/package.json ./apps/web/package.json
COPY packages/shared/package.json ./packages/shared/package.json
COPY vendor/xlsx-0.20.3.tgz ./vendor/xlsx-0.20.3.tgz
RUN pnpm install --frozen-lockfile --filter web... --ignore-scripts
COPY tsconfig.json ./
COPY apps/web/ ./apps/web/
COPY packages/shared/ ./packages/shared/
COPY scripts/build-functions-shared.cjs ./scripts/build-functions-shared.cjs
RUN node scripts/build-functions-shared.cjs
COPY scripts/import-ai/ ./scripts/import-ai/
COPY backend/functions/puScraper.js backend/functions/puTronClassRefresh.js backend/functions/tronClassScraper.js ./backend/functions/
COPY backend/functions/tronClassAccountLifecycle.js backend/functions/tronClassSchoolGrantLifecycle.js backend/functions/tronClassSchoolSession.js ./backend/functions/
COPY backend/functions/dormWorkflow.js backend/functions/authz.js backend/functions/dormName.js backend/functions/dormSsoIdentity.js ./backend/functions/
RUN ln -s ../../apps/web/node_modules backend/functions/node_modules
COPY backend/functions/campusStoryAccessBinding.js ./backend/functions/
COPY backend/functions/courseVerification.js backend/functions/teacherAppeals.js backend/functions/accountLifecycle.js ./backend/functions/
COPY backend/functions/campusAnnouncements/catalog.js ./backend/functions/campusAnnouncements/
COPY backend/functions/lib/notificationService.js backend/functions/lib/puGradeDocument.js backend/functions/lib/puTimetableDocument.js backend/functions/lib/puCreditSummary.js backend/functions/lib/puOfficialCreditAudit.js backend/functions/lib/puCourseTime.js backend/functions/lib/taipeiDay.js backend/functions/lib/puSessionStore.js backend/functions/lib/puCampusTransport.js ./backend/functions/lib/

# These are public browser settings. Never pass server credentials as build args.
ARG NEXT_PUBLIC_FIREBASE_API_KEY
ARG NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN
ARG NEXT_PUBLIC_FIREBASE_PROJECT_ID
ARG NEXT_PUBLIC_FIREBASE_STORAGE_BUCKET
ARG NEXT_PUBLIC_FIREBASE_MESSAGING_SENDER_ID
ARG NEXT_PUBLIC_FIREBASE_APP_ID
ARG NEXT_PUBLIC_SITE_URL=https://nuni.tw
ARG NEXT_PUBLIC_FUNCTIONS_BASE_URL
ARG NEXT_PUBLIC_FILE_STORAGE_BACKEND=
ENV NEXT_PUBLIC_FUNCTIONS_BASE_URL=$NEXT_PUBLIC_FUNCTIONS_BASE_URL
ENV NEXT_PUBLIC_FILE_STORAGE_BACKEND=$NEXT_PUBLIC_FILE_STORAGE_BACKEND
ENV NEXT_PUBLIC_CLOUD_FUNCTION_REGION=asia-east1
ENV NEXT_PUBLIC_DEFAULT_SCHOOL_ID=pu
ENV NEXT_PUBLIC_ALLOW_LOCAL_MOCK_AUTH=false
ENV NEXT_PUBLIC_ENABLE_UNIVERSAL_DEV_ACCOUNTS=false
RUN node -e "for(const name of ['API_KEY','AUTH_DOMAIN','PROJECT_ID','STORAGE_BUCKET','MESSAGING_SENDER_ID','APP_ID'])if(!process.env['NEXT_PUBLIC_FIREBASE_'+name])throw new Error('Missing public Firebase build setting: '+name)"
# Keep test-only imports out of the standalone production typecheck.
RUN find apps/web -path '*/node_modules' -prune -o -type f \
    \( -name '*.test.ts' -o -name '*.test.tsx' -o -name '*.spec.ts' -o -name '*.spec.tsx' \) \
    -exec rm -f {} +
RUN pnpm --filter web build

FROM base AS runtime
ENV NODE_ENV=production
ENV PORT=8080
ENV HOSTNAME=0.0.0.0
WORKDIR /app
COPY --from=build --chown=node:node /build/apps/web/.next/standalone/ ./
COPY --from=build --chown=node:node /build/apps/web/.next/static/ ./apps/web/.next/static/
COPY --from=build --chown=node:node /build/apps/web/public/ ./apps/web/public/
WORKDIR /app/apps/web
RUN node -e "require('sharp')"
USER node
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=5s --start-period=30s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+process.env.PORT+'/health/live').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node", "server.js"]

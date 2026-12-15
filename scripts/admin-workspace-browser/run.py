"""Exercise the real admin components with synthetic, locally fulfilled API calls.

Run from any directory: python scripts/admin-workspace-browser/run.py
Requires Node 22, installed workspace dependencies, Python Playwright and Chromium.
ADMIN_BROWSER_NODE, ADMIN_BROWSER_CHROMIUM and ADMIN_BROWSER_OUTPUT are optional.
No real session, school service, backend, or public deployment is contacted.
"""

import asyncio
import hashlib
import json
import mimetypes
import os
import re
import shutil
import subprocess
import traceback
from datetime import datetime, timedelta, timezone
from pathlib import Path
from urllib.parse import parse_qs, urlparse

from playwright.async_api import async_playwright, expect


async def start_proxy(page, fixture):
    """Proxy access starts only after the operator checks the school and scope, then confirms once."""
    writes_before = len(fixture.writes)
    await page.get_by_role("button", name="開始代操作", exact=True).click()
    confirm = page.get_by_role("button", name="確認開始代操作", exact=True)
    await expect(confirm).to_be_disabled()
    assert len(fixture.writes) == writes_before, "Starting proxy access must wait for confirmation"
    await page.get_by_role("checkbox", name="已核對學校與代操作範圍", exact=True).check()
    await confirm.click()
    started = page.get_by_role("status", name="學校代操作已開始", exact=True)
    await expect(started).to_be_visible()
    await started.get_by_role("button", name="完成", exact=True).click()
    await expect(page.get_by_role("button", name="結束代操作", exact=True)).to_be_visible()


async def adjust_store(scope, name, *, mode=None, published=None):
    """A store's service and visibility change through one review: edit, check, confirm."""
    await scope.get_by_role("button", name=f"調整{name}的服務方式", exact=True).click()
    if mode is not None:
        await scope.get_by_label(f"{name}的服務方式", exact=True).select_option(mode)
    if published is not None:
        await scope.get_by_role("switch", name=f"{name}公開於店家目錄", exact=True).set_checked(published)
    await scope.get_by_role("button", name="確認內容", exact=True).click()
    confirm = scope.get_by_role("button", name="確認調整", exact=True)
    await expect(confirm).to_be_disabled()
    await scope.get_by_role("checkbox", name="我已核對內容", exact=True).check()
    await confirm.click()


async def file_on_behalf(filing, fixture):
    """An on-behalf application is reviewed, checked and then sent once."""
    writes_before = len(fixture.writes)
    await filing.get_by_role("button", name="確認內容", exact=True).click()
    send = filing.get_by_role("button", name="代送正式申請", exact=True)
    await expect(send).to_be_disabled()
    assert len(fixture.writes) == writes_before, "Reviewing an on-behalf application must not send it"
    await filing.get_by_role("checkbox", name="我已核對內容", exact=True).check()
    await send.click()


def link_name(label):
    """Exact link name; a link that opens a new tab may end with （另開分頁）, with or without a space before it."""
    return re.compile('^' + re.escape(label) + r'(?: ?（另開分頁）)?$')

ROOT = Path(__file__).resolve().parents[2]
OUT = Path(os.environ.get("ADMIN_BROWSER_OUTPUT", ROOT / "tmp/admin-workspace-browser")).resolve()
DIST = OUT / "dist"
ORIGIN = "http://127.0.0.1:4123"
STAMP = "2026-11-06T09:00:00.000Z"
SCHOOL_APPLICATION = "soa_33333333-3333-4333-8333-333333333333"
AFFILIATION = "cwaa_44444444-4444-4444-8444-444444444444"
MERCHANT_INTEREST = "mpi_55555555-5555-4555-8555-555555555555"
MERCHANT_APPLICATION = "fma_66666666-6666-4666-8666-666666666666"


def school(tenant_id, name, state="open"):
    return dict(kind="tenant", applicationId=None, tenantId=tenant_id, displayName=name,
                emailDomain=None, lifecycle=state, description="校方窗口與管理服務的合成驗收資料。",
                modules=dict(leave=False, identity=False, food=False), peopleCount=0, merchantCount=0)


class Fixture:
    """Mutable fixture state follows the existing platform-admin response DTOs."""

    def __init__(self, role="operator"):
        self.role = role
        self.context = "a" * 43
        self.requests = []
        self.writes = []
        self.errors = []
        self.failed_reads = set()
        self.holds = {}
        self.schools = [school("school-a", "青禾科技大學"),
                        school("school-b", "海風大學", "provisioned")]
        self.people = {}
        self.proxies = {}
        self.school_roles = [dict(tenantId="school-b", schoolName="海風大學", personId="person-1", role="school_admin")]
        self.school_applications = [dict(
            id=SCHOOL_APPLICATION, state="pending", displayName="山川大學",
            proposedTenantId="school-c", proposedEmailDomain="school-c.example.test",
            contactName="合成申請人", contactEmail="school-c@example.test",
            justification="校方聯絡窗口已準備服務接入資料，請查核校方代表與管理權責。",
            tenantId=None, tenantState=None, honestyBanner="核准只建立學校資料。",
            createdAt=STAMP, decidedAt=None,
        )]
        self.affiliations = [dict(
            id=AFFILIATION, workspaceId="cw_11111111-1111-4111-8111-111111111111",
            workspaceTitle="資訊管理專題：校園資料治理與跨單位服務設計",
            tenantId="school-a", sectionId=None,
            justification="教師提出課班掛靠，供管理員核對課程與所屬學校。",
            state="pending", honestyBanner="課班掛靠不改變正式學籍或選課。",
            createdAt=STAMP, decidedAt=None, decisionReason=None,
        )]
        self.interest = [dict(
            id=MERCHANT_INTEREST, brandName="青禾咖啡", schoolName="青禾科技大學",
            contactName="合成店主", contactEmail="merchant@example.test",
            note="提供飲品與輕食，須另行確認校內營業範圍與可提供的服務。",
            state="submitted", createdAt=STAMP, decidedAt=None,
        )]
        self.merchant_applications = [dict(
            tenantId="school-a", tenantName="青禾科技大學",
            applicationId=MERCHANT_APPLICATION, brandName="慢慢食堂",
            locationName="學生生活館二樓共享餐飲空間與戶外取餐窗口",
            contactName="合成店主", contactEmail="restaurant@example.test",
            state="submitted", version=3, submittedAt=STAMP,
        )]
        self.merchant_programs = [dict(tenantId="school-a", name="青禾科技大學", note="", campuses=[])]
        # Extra operations the deployed API advertises; an older API has none.
        self.capabilities = []
        self.onboarding = {}
        self.invites = {}
        self.catalog = [dict(
            tenantId="school-a", tenantName="青禾科技大學", locationId="food-location-a",
            locationName="圖書館旁餐車", merchantMode="info_only", merchantModeLabel="資訊展示",
            sourceLabel="校方提供", sourceUpdatedAt=STAMP, published=True,
            locationStatus="open", publicAccess=True,
        )]
        self.reports = [dict(
            id="report-one", tenantId="school-a", postId="post-one", state="open", version=2,
            reason="spam", createdAt=STAMP, detail="重複刊登廣告，請管理員確認原文。",
            snapshot=dict(id="post-one", tenantId="school-a", tenantName="青禾科技大學",
                          communityId="community-one", communityName="校園交流",
                          text="供介面驗收使用的合成檢舉貼文內容。",
                          author=dict(displayName="合成發文者", isSelf=False),
                          publishedAt=STAMP, version=4),
            decisionReason=None, canDecide=True,
        )]

    def people_for(self, tenant_id):
        item = next(row for row in self.schools if row["tenantId"] == tenant_id)
        people = self.people.setdefault(tenant_id, [])
        admins = [row for row in people if row["role"] == "school_admin" and row["state"] == "active"]
        return dict(
            tenantId=tenant_id, displayName=item["displayName"], tenantState=item["lifecycle"],
            hasRoleAdmin=bool(admins),
            roleAdmins=[dict(personId=row["personId"], displayName=row["displayName"]) for row in admins],
            people=people, honesty="僅包含已核發的管理員與職員授權。",
        )

    def onboarding_for(self, tenant_id):
        assert tenant_id in [row["tenantId"] for row in self.schools], tenant_id
        return self.onboarding.setdefault(tenant_id, dict(
            tenantId=tenant_id, note="",
            open=any(row["tenantId"] == tenant_id for row in self.merchant_programs),
            campuses=[dict(id="main", name="主校區")]))

    def invites_for(self, tenant_id):
        assert "school-invites" in self.capabilities, "Held roles on an API without them"
        assert tenant_id in [row["tenantId"] for row in self.schools], tenant_id
        return dict(tenantId=tenant_id, invites=self.invites.setdefault(tenant_id, []))

    def hold(self, tenant_id, body):
        """A role kept for a Google account that has not signed in yet."""
        assert set(body) == {"email", "role", "idempotencyKey"}, body
        assert body["role"] in ("school_admin", "school_staff") and "@" in body["email"], body
        assert isinstance(body["idempotencyKey"], str) and 8 <= len(body["idempotencyKey"]) <= 100, body
        pending = self.invites_for(tenant_id)["invites"]
        email = body["email"].lower()
        if not email.startswith("never-signed-in"):
            return 409, {"error": "SCHOOL_INVITE_ACCOUNT_EXISTS"}
        if any(row["email"] == email for row in pending):
            return 409, {"error": "SCHOOL_INVITE_ALREADY_PENDING"}
        if not self.people_for(tenant_id)["hasRoleAdmin"] and body["role"] != "school_admin":
            return 409, {"error": "SCHOOL_FIRST_PERSON_MUST_BE_ADMIN"}
        now = datetime.now(timezone.utc)
        pending.insert(0, dict(
            inviteId=f"invite-{len(pending) + 1}", email=email, role=body["role"],
            invitedAt=now.isoformat(), expiresAt=(now + timedelta(days=14)).isoformat()))
        return 200, self.invites_for(tenant_id)

    def release(self, tenant_id, invite_id, body):
        assert set(body) == {"idempotencyKey"}, body
        pending = self.invites_for(tenant_id)["invites"]
        if not any(row["inviteId"] == invite_id for row in pending):
            return 404, {"error": "SCHOOL_INVITE_NOT_FOUND"}
        pending[:] = [row for row in pending if row["inviteId"] != invite_id]
        return 200, self.invites_for(tenant_id)

    def proxy_open(self, tenant_id):
        proxy = self.proxies.get(tenant_id)
        return bool(proxy) and not proxy["ended"]

    def needs_proxy(self, tenant_id):
        item = next(row for row in self.schools if row["tenantId"] == tenant_id)
        return self.role == "operator" and item["lifecycle"] == "open" and not self.proxy_open(tenant_id)

    def bind(self, tenant_id, body):
        """Mirror the pinned bind rules the interface has to explain to an administrator."""
        assert bool(body.get("email")) != bool(body.get("personId")), body
        assert body["role"] in ("school_admin", "school_staff"), body
        assert isinstance(body["idempotencyKey"], str) and 8 <= len(body["idempotencyKey"]) <= 100, body
        people = self.people.setdefault(tenant_id, [])
        email = body.get("email")
        if email and email.startswith("never-signed-in"):
            return 404, {"error": "SCHOOL_FIRST_TEACHER_ACCOUNT_NOT_FOUND"}
        if any(row["email"] == email and row["state"] == "active" for row in people):
            return 409, {"error": "SCHOOL_PERSON_ALREADY_BOUND"}
        if not self.people_for(tenant_id)["hasRoleAdmin"] and body["role"] != "school_admin":
            return 409, {"error": "SCHOOL_FIRST_PERSON_MUST_BE_ADMIN"}
        number = len(people) + 1
        people.append(dict(
            personId=f"person-{number}", displayName="合成校方管理員" if number == 1 else f"合成校方人員 {number}",
            email=email, role=body["role"],
            roleLabel="學校管理員" if body["role"] == "school_admin" else "學校職員",
            state="active", stateLabel="使用中"))
        return 200, self.people_for(tenant_id)

    def person_action(self, tenant_id, person_id, action, body):
        assert isinstance(body["idempotencyKey"], str) and 8 <= len(body["idempotencyKey"]) <= 100, body
        person = next(row for row in self.people.get(tenant_id, []) if row["personId"] == person_id)
        admins = self.people_for(tenant_id)["roleAdmins"]
        last_admin = len(admins) == 1 and admins[0]["personId"] == person_id
        if action == "role":
            assert set(body) == {"role", "idempotencyKey"}, body
            if last_admin and body["role"] != "school_admin":
                return 409, {"error": "SCHOOL_LAST_ADMIN_REQUIRED"}
            person.update(role=body["role"], roleLabel="學校管理員" if body["role"] == "school_admin" else "學校職員")
        else:
            assert set(body) == {"idempotencyKey"}, body
            if last_admin and action in ("suspend", "revoke"):
                return 409, {"error": "SCHOOL_LAST_ADMIN_REQUIRED"}
            state, label = dict(suspend=("suspended", "已停用"), revoke=("revoked", "已撤銷"), restore=("active", "使用中"))[action]
            person.update(state=state, stateLabel=label)
        return 200, self.people_for(tenant_id)

    @staticmethod
    def decision(body, max_length=1000):
        assert set(body) == {"decision", "reason", "idempotencyKey"}, body
        assert body["decision"] in ("approve", "reject"), body
        assert 5 <= len(body["reason"].strip()) <= max_length, body
        assert 8 <= len(body["idempotencyKey"]) <= 100, body

    async def route(self, route):
        try:
            await self.handle(route)
        except Exception as failure:
            self.errors.append(dict(path=urlparse(route.request.url).path, message=str(failure)))
            await route.fulfill(status=599, json={"error": "FIXTURE_CONTRACT_MISMATCH"})

    async def handle(self, route):
        request = route.request
        url = urlparse(request.url)
        path, method = url.path, request.method
        if f"{url.scheme}://{url.netloc}" != ORIGIN:
            self.errors.append(dict(path=path, message="External request blocked"))
            return await route.abort()
        if path == "/favicon.ico" and method == "GET":
            return await route.fulfill(status=204, body="")
        if not path.startswith("/api/"):
            file = DIST / ("index.html" if path in ("/admin", "/admin/ops", "/admin/school-review", "/school/admin",
                                                     "/school/admin/members", "/school/admin/review", "/school/admin/records", "/school/admin/settings") else path.lstrip("/"))
            assert file.resolve().is_relative_to(DIST), "Static path escaped fixture output"
            assert method == "GET" and file.is_file(), f"Unknown local asset: {path}"
            mime = mimetypes.guess_type(file)[0] or "application/octet-stream"
            return await route.fulfill(body=file.read_bytes(), content_type=mime,
                                      headers={"Cache-Control": "no-store",
                                               "Content-Security-Policy": "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self' data:; connect-src 'self'"})
        self.requests.append(dict(path=path, method=method, query=url.query))
        assert request.headers.get("x-campus-session") == self.context, "Wrong session context"
        if path.startswith("/api/school-admin/"):
            return await self.school_admin(route, path.removeprefix("/api/school-admin/"), method, url)
        if path == "/api/nuni/merchant-onboarding-programs":
            assert method == "GET" and not url.query and self.role == "operator", "Unexpected store programme read"
            return await route.fulfill(json={"programs": self.merchant_programs})
        assert path.startswith("/api/platform-admin/"), "Unexpected API realm"
        assert self.role == "operator", "Guest/non-operator requested management data"
        if path in self.holds:
            await self.holds[path].wait()
        if path in self.failed_reads and method == "GET":
            return await route.fulfill(status=503, json={"error": "TEMPORARILY_UNAVAILABLE"})
        endpoint = path.removeprefix("/api/platform-admin/")
        if method == "GET":
            if endpoint == "capabilities":
                assert not url.query
                return await route.fulfill(json={"capabilities": self.capabilities})
            if re.fullmatch(r"schools/[a-z-]+/merchant-onboarding", endpoint):
                assert "merchant-onboarding" in self.capabilities and not url.query, "Store onboarding read on an API without it"
                return await route.fulfill(json=self.onboarding_for(endpoint.split("/")[1]))
            if endpoint == "schools":
                assert set(parse_qs(url.query)) <= {"q"}
                return await route.fulfill(json={"schools": self.schools})
            if endpoint == "school-applications":
                assert parse_qs(url.query) == {"scope": ["pending"]}
                return await route.fulfill(json={"applications": [row for row in self.school_applications if row["state"] == "pending"], "operatorHonesty": "核准只建立學校資料。"})
            if endpoint == "class-workspace-affiliation-applications":
                assert not url.query
                return await route.fulfill(json={"applications": [row for row in self.affiliations if row["state"] == "pending"], "operatorHonesty": "課班掛靠不改變正式學籍。"})
            if endpoint == "merchants":
                return await route.fulfill(json=dict(interest=self.interest, applications=self.merchant_applications, catalog=self.catalog, honesty="核准不會直接開放點餐。"))
            if endpoint == "people":
                tenant_id = parse_qs(url.query).get("tenantId", [None])[0]
                assert tenant_id in [row["tenantId"] for row in self.schools]
                return await route.fulfill(json=self.people_for(tenant_id))
            if endpoint == "school-invites":
                assert set(parse_qs(url.query)) == {"tenantId"}, url.query
                return await route.fulfill(json=self.invites_for(parse_qs(url.query)["tenantId"][0]))
            if re.fullmatch(r"schools/[a-z-]+/proxy", endpoint):
                tenant_id = endpoint.split("/")[1]
                return await route.fulfill(json=self.proxies.get(tenant_id) or dict(tenantId=tenant_id, expiresAt="1970-01-01T00:00:00.000Z", extended=False, ended=True))
            if endpoint == "reports":
                state = parse_qs(url.query).get("state", ["open"])[0]
                return await route.fulfill(json={"items": [row for row in self.reports if row["state"] == state]})
            if endpoint == "audit":
                return await route.fulfill(json={"records": []})
            if endpoint == "boards":
                return await route.fulfill(json={"items": []})
            if endpoint in ("oversight/lost-found", "oversight/clubs", "oversight/events"):
                state = parse_qs(url.query).get("state", ["pending"])[0]
                assert state in ("pending", "approved", "rejected", "hidden", "all"), url.query
                return await route.fulfill(json={"items": []})
            if endpoint == "oversight/data-sources":
                tenant_id = parse_qs(url.query).get("tenantId", [None])[0]
                source = next((row for row in self.schools if row["tenantId"] == tenant_id), None)
                assert source, url.query
                return await route.fulfill(json=dict(
                    schoolId=tenant_id, schoolName=source["displayName"], version=1, rows=[]))
            if endpoint == "oversight/announcements":
                tenant_id = parse_qs(url.query).get("tenantId", [None])[0]
                assert tenant_id in [row["tenantId"] for row in self.schools], url.query
                return await route.fulfill(json={"items": []})
            if endpoint == "oversight/course-verifications":
                tenant_id = parse_qs(url.query).get("tenantId", [None])[0]
                assert tenant_id in [row["tenantId"] for row in self.schools], url.query
                return await route.fulfill(json={"courses": [], "truncated": False})
        assert method == "POST", f"Unknown endpoint: {method} {endpoint}"
        body = request.post_data_json
        status = 200
        decision = re.fullmatch(r"school-applications/(soa_[0-9a-f-]{36})/decision", endpoint)
        person = re.fullmatch(r"people/([a-z-]+)/(person-\d+)/(role|suspend|revoke|restore)", endpoint)
        store = re.fullmatch(r"merchants/locations/([a-z-]+)/([a-z-]+)/(mode|publish)", endpoint)
        released = re.fullmatch(r"school-invites/([a-z-]+)/(invite-\d+)/revoke", endpoint)
        if endpoint == "school-invites" or released:
            tenant_id = released.group(1) if released else body.pop("tenantId")
            if self.needs_proxy(tenant_id):
                status, result = 403, {"error": "SCHOOL_OPS_PROXY_REQUIRED"}
            elif released:
                status, result = self.release(tenant_id, released.group(2), body)
            else:
                status, result = self.hold(tenant_id, body)
        elif endpoint == "school-applications":
            assert set(body) == {"displayName", "proposedTenantId", "proposedEmailDomain", "contactName",
                                 "contactEmail", "justification", "idempotencyKey"}, body
            assert re.fullmatch(r"[a-z0-9][a-z0-9-]{0,62}[a-z0-9]", body["proposedTenantId"]), body
            assert 8 <= len(body["justification"]) <= 1000, body
            if any(row["emailDomain"] == body["proposedEmailDomain"] for row in self.schools):
                status, result = 409, {"error": "SCHOOL_ONBOARDING_DOMAIN_TAKEN"}
            else:
                result = dict(
                    id="soa_99999999-9999-4999-8999-999999999999", state="pending",
                    displayName=body["displayName"], proposedTenantId=body["proposedTenantId"],
                    proposedEmailDomain=body["proposedEmailDomain"], contactName=body["contactName"],
                    contactEmail=body["contactEmail"], justification=body["justification"],
                    tenantId=None, tenantState=None, honestyBanner="核准只建立學校資料。",
                    createdAt=STAMP, decidedAt=None)
                self.school_applications.append(result)
        elif decision:
            self.decision(body)
            item = next(row for row in self.school_applications if row["id"] == decision.group(1))
            assert item["state"] == "pending", "Application decided twice"
            item.update(state="approved" if body["decision"] == "approve" else "rejected", decidedAt=STAMP)
            if body["decision"] == "approve":
                item.update(tenantId=item["proposedTenantId"], tenantState="provisioned")
                created = school(item["proposedTenantId"], item["displayName"], "provisioned")
                created["emailDomain"] = item["proposedEmailDomain"]
                self.schools.append(created)
            result = item
        elif endpoint == "people/bind":
            assert set(body) <= {"tenantId", "email", "personId", "role", "idempotencyKey"}, body
            if self.needs_proxy(body["tenantId"]):
                status, result = 403, {"error": "SCHOOL_OPS_PROXY_REQUIRED"}
            else:
                status, result = self.bind(body["tenantId"], body)
        elif person:
            if self.needs_proxy(person.group(1)):
                status, result = 403, {"error": "SCHOOL_OPS_PROXY_REQUIRED"}
            else:
                status, result = self.person_action(person.group(1), person.group(2), person.group(3), body)
        elif store:
            row = next(item for item in self.catalog if item["tenantId"] == store.group(1) and item["locationId"] == store.group(2))
            if self.needs_proxy(store.group(1)):
                status, result = 403, {"error": "SCHOOL_OPS_PROXY_REQUIRED"}
            elif store.group(3) == "mode":
                assert set(body) == {"merchantMode"} and body["merchantMode"] in ("full", "showcase_link", "info_only"), body
                row.update(merchantMode=body["merchantMode"], merchantModeLabel="已更新")
                result = row
            else:
                assert set(body) == {"published"} and isinstance(body["published"], bool), body
                row.update(published=body["published"], publicAccess=body["published"],
                           locationStatus="open" if body["published"] else "closed")
                result = row
        elif endpoint == f"merchants/interest/{MERCHANT_INTEREST}/decision":
            self.decision(body, 500)
            result = self.interest[0]
            result.update(state="approved" if body["decision"] == "approve" else "rejected", decidedAt=STAMP)
        elif endpoint == f"merchants/applications/school-a/{MERCHANT_APPLICATION}/decision":
            assert set(body) == {"decision", "reason", "expectedVersion"}, body
            assert body["decision"] in ("approve", "reject"), body
            assert 5 <= len(body["reason"].strip()) <= 500, body
            assert body["expectedVersion"] == self.merchant_applications[0]["version"], body
            item = self.merchant_applications[0]
            item.update(state="approved" if body["decision"] == "approve" else "rejected", version=item["version"] + 1)
            # The decision endpoint returns the application projection, not the
            # cross-school oversight row returned by GET /merchants.
            result = dict(
                tenantId=item["tenantId"], applicationId=MERCHANT_APPLICATION,
                businessKind="campus-stall", legalName="合成店家", brandName=item["brandName"],
                businessRegistrationNumber=None, foodBusinessRegistrationNumber=None,
                contactName=item["contactName"], contactEmail=item["contactEmail"],
                contactPhone="0900000000", locationName=item["locationName"],
                operatingAddress="合成校區", campusLabel="青禾本部", campusId="campus-a",
                serviceModes=["pickup"], state=item["state"], version=item["version"],
                businessRegistryCheck="not-applicable", foodRegistryCheck="not-applicable",
                reasonCode="platform-operator-reviewed", reviewerNote=body["reason"],
                merchantId="merchant_77777777-7777-4777-8777-777777777777",
                locationId="food-location_88888888-8888-4888-8888-888888888888",
                submittedAt=STAMP, updatedAt=STAMP,
            )
        elif endpoint == f"class-workspace-affiliation-applications/{AFFILIATION}/decision":
            self.decision(body, 500)
            result = self.affiliations[0]
            result.update(state="approved" if body["decision"] == "approve" else "rejected", decidedAt=STAMP, decisionReason=body["reason"])
        elif re.fullmatch(r"schools/[a-z-]+/proxy/(start|end|extend)", endpoint):
            assert not body, body
            tenant_id = endpoint.split("/")[1]
            result = dict(tenantId=tenant_id, expiresAt=(datetime.now(timezone.utc) + timedelta(minutes=15)).isoformat(), extended=endpoint.endswith("/extend"), ended=endpoint.endswith("/end"))
            self.proxies[tenant_id] = result
        elif re.fullmatch(r"schools/[a-z-]+/open", endpoint):
            tenant_id = endpoint.split("/")[1]
            assert set(body) == {"reason", "idempotencyKey"}, body
            assert self.people_for(tenant_id)["hasRoleAdmin"], "Opening before administrator binding"
            assert 5 <= len(body["reason"].strip()) <= 1000, body
            next(row for row in self.schools if row["tenantId"] == tenant_id)["lifecycle"] = "open"
            result = dict(tenantId=tenant_id, tenantState="open", honestyNote="學校已開通。")
        elif re.fullmatch(r"schools/[a-z-]+/reopen", endpoint):
            assert "school-reopen" in self.capabilities, "Reopen on an API without it"
            assert set(body) == {"reason", "idempotencyKey"} and 5 <= len(body["reason"].strip()) <= 1000, body
            item = next(row for row in self.schools if row["tenantId"] == endpoint.split("/")[1])
            if item["lifecycle"] != "suspended":
                status, result = 409, {"error": "SCHOOL_TENANT_REOPEN_STATE_INVALID"}
            else:
                item["lifecycle"] = "open"
                result = dict(tenantId=item["tenantId"], tenantState="open", honestyNote="學校已重新開通。")
        elif re.fullmatch(r"schools/[a-z-]+/merchant-onboarding", endpoint):
            assert "merchant-onboarding" in self.capabilities, "Store onboarding write on an API without it"
            assert {"open", "idempotencyKey"} <= set(body) <= {"open", "note", "idempotencyKey"}, body
            assert isinstance(body["open"], bool) and len(body.get("note", "")) <= 500, body
            tenant_id = endpoint.split("/")[1]
            if self.needs_proxy(tenant_id):
                status, result = 403, {"error": "SCHOOL_OPS_PROXY_REQUIRED"}
            else:
                result = self.onboarding_for(tenant_id)
                result.update(open=body["open"], note=body.get("note", result["note"]))
                name = next(row for row in self.schools if row["tenantId"] == tenant_id)["displayName"]
                self.merchant_programs = [row for row in self.merchant_programs if row["tenantId"] != tenant_id]
                if body["open"]:
                    self.merchant_programs.append(dict(tenantId=tenant_id, name=name, note=result["note"], campuses=result["campuses"]))
        elif endpoint == "merchants/applications/on-behalf":
            assert "merchant-application-on-behalf" in self.capabilities, "Filing for a store on an API without it"
            required = {"applicantEmail", "tenantId", "campusId", "businessKind", "legalName", "brandName", "contactName",
                        "contactEmail", "contactPhone", "locationName", "operatingAddress", "serviceModes", "idempotencyKey"}
            assert required <= set(body) <= required | {"businessRegistrationNumber", "foodBusinessRegistrationNumber"}, body
            assert body["campusId"] in [row["id"] for row in self.onboarding_for(body["tenantId"])["campuses"]], body
            assert body["serviceModes"] and all(value == value.strip() and value for value in (body["brandName"], body["locationName"])), body
            if body["applicantEmail"] == "never-signed-in@example.test":
                status, result = 404, {"error": "MERCHANT_APPLICANT_ACCOUNT_NOT_FOUND"}
            else:
                result = dict(
                    tenantId=body["tenantId"],
                    tenantName=next(row for row in self.schools if row["tenantId"] == body["tenantId"])["displayName"],
                    applicationId="ma_99999999-9999-4999-8999-999999999999", brandName=body["brandName"],
                    locationName=body["locationName"], contactName=body["contactName"],
                    contactEmail=body["contactEmail"], state="submitted", version=1, submittedAt=STAMP)
                self.merchant_applications.append(result)
        else:
            raise AssertionError(f"Unknown write: {endpoint}")
        self.writes.append(dict(path=path, body=body, status=status))
        await route.fulfill(status=status, json=result)

    async def school_admin(self, route, endpoint, method, url):
        """The school administrator's own door: one school, people only."""
        assert self.role in ("school-admin", "member"), "Signed-out visitor requested school data"
        roles = self.school_roles if self.role == "school-admin" else []
        if method == "GET":
            assert endpoint in ("workspace", "school", "merchants", "invites"), f"Unknown school read: {endpoint}"
            if not roles:
                return await route.fulfill(status=403, json={"error": "SCHOOL_ROLE_REQUIRED"})
            role = roles[0]
            if endpoint != "workspace":
                assert parse_qs(url.query) == {"tenantId": [role["tenantId"]]} and role["role"] == "school_admin", url.query
                if endpoint == "invites":
                    return await route.fulfill(json=self.invites_for(role["tenantId"]))
                needed = "school-detail" if endpoint == "school" else "school-merchants"
                assert needed in self.capabilities, f"{endpoint} read on an API without it"
                if endpoint == "school":
                    return await route.fulfill(json={"school": next(row for row in self.schools if row["tenantId"] == role["tenantId"])})
                return await route.fulfill(json={"catalog": [row for row in self.catalog if row["tenantId"] == role["tenantId"]]})
            return await route.fulfill(json=dict(
                schools=[{key: row[key] for key in ("tenantId", "schoolName", "role")} for row in roles],
                school={key: role[key] for key in ("tenantId", "schoolName", "role")},
                people=self.people_for(role["tenantId"]), capabilities=self.capabilities))
        body = route.request.post_data_json
        tenant_id = body.pop("tenantId")
        assert any(row["tenantId"] == tenant_id and row["role"] == "school_admin" for row in roles), "Wrong school"
        person = re.fullmatch(r"people/(person-\d+)/(role|suspend|revoke|restore)", endpoint)
        store = re.fullmatch(r"merchants/([a-z-]+)/(mode|publish)", endpoint)
        item = next(row for row in self.schools if row["tenantId"] == tenant_id)
        status = 200
        released = re.fullmatch(r"invites/(invite-\d+)/revoke", endpoint)
        if endpoint == "people/bind":
            status, result = self.bind(tenant_id, body)
        elif endpoint == "invites":
            status, result = self.hold(tenant_id, body)
        elif released:
            status, result = self.release(tenant_id, released.group(1), body)
        elif endpoint == "school/profile":
            assert set(body) == {"displayName", "description", "idempotencyKey"} and body["displayName"].strip(), body
            item.update(displayName=body["displayName"], description=body["description"])
            for row in roles:
                if row["tenantId"] == tenant_id:
                    row["schoolName"] = body["displayName"]
            result = item
        elif endpoint == "school/modules":
            assert set(body) == {"leave", "identity", "food", "idempotencyKey"}, body
            assert all(isinstance(body[key], bool) for key in ("leave", "identity", "food")), body
            item["modules"] = {key: body[key] for key in ("leave", "identity", "food")}
            result = item
        elif store:
            result = next(row for row in self.catalog if row["tenantId"] == tenant_id and row["locationId"] == store.group(1))
            if store.group(2) == "mode":
                assert set(body) == {"merchantMode"} and body["merchantMode"] in ("full", "showcase_link", "info_only"), body
                result.update(merchantMode=body["merchantMode"], merchantModeLabel="已更新")
            else:
                assert set(body) == {"published"} and isinstance(body["published"], bool), body
                result.update(published=body["published"], publicAccess=body["published"],
                              locationStatus="open" if body["published"] else "closed")
        else:
            assert person, f"Unknown school write: {endpoint}"
            status, result = self.person_action(tenant_id, person.group(1), person.group(2), body)
        self.writes.append(dict(path=url.path, body=body, status=status))
        await route.fulfill(status=status, json=result)


# Five areas in the site rail; sections inside an area are in-page tabs from 1140px,
# and individual sidebar buttons below that. Oversight destinations live in the
# existing school and content groups. These fixtures leave the food counter off
# and do not advertise account/operator capabilities.
NAV_GROUPS = {
    "營運總覽": ["營運總覽"],
    "資格審核": ["學校申請", "店家申請", "課班掛靠"],
    "學校與成員": ["學校", "店家目錄", "學校資料來源", "校園公告", "課程認證"],
    "內容與檢舉": ["社群檢舉", "公開看板", "失物", "社團", "活動"],
    "稽核紀錄": ["稽核紀錄"],
}
SIDEBAR_SECTIONS = [section for sections in NAV_GROUPS.values() for section in sections]


async def navigation_items(page):
    """Use the rendered navigation: section buttons or a site's area links."""
    sidebar = page.get_by_role("navigation", name="平台管理項目", include_hidden=True)
    rail = page.get_by_role("navigation", name="平台管理導覽")
    sidebar_visible, rail_visible = await sidebar.is_visible(), await rail.is_visible()
    assert not (sidebar_visible and rail_visible), "Platform areas are listed twice"
    if sidebar_visible:
        return sidebar, "button"
    if rail_visible:
        return rail, "link"
    return None, None


async def check_layout(page, report, label):
    navigation, role = await navigation_items(page)
    if navigation is None:
        await expect(page.get_by_role("button", name="管理選單", exact=True)).to_be_visible()
        navigation, role = page.get_by_role("navigation", name="平台管理項目", include_hidden=True), "button"
    expected_items = SIDEBAR_SECTIONS if role == "button" else list(NAV_GROUPS)
    items = navigation.get_by_role(role, include_hidden=True)
    await expect(items).to_have_count(len(expected_items))
    await expect(items).to_have_text(expected_items)
    overflow = await page.evaluate("document.documentElement.scrollWidth > innerWidth + 1")
    assert not overflow, f"{label}: horizontal overflow"
    undersized = await navigation.locator("button, a").evaluate_all("""nodes => nodes.filter(node => {
      const rect = node.getBoundingClientRect();
      return node.checkVisibility() && (rect.height < 43.5 || rect.width < 43.5);
    }).map(node => ({text: node.textContent, height: node.getBoundingClientRect().height}))""")
    assert not undersized, f"{label}: undersized navigation controls: {undersized}"
    assert await page.locator("h1").count() == 1, f"{label}: duplicate primary page headings"
    report["checks"].append(
        f"{label}: {len(expected_items)} named navigation destinations, no overflow, 44px navigation, one primary heading"
    )


async def check_overview_table_scroll(page, report, label):
    original = await page.evaluate_handle("({active: document.activeElement, x: scrollX, y: scrollY})")
    try:
        for caption, last_column in (("需要處理", "狀態"), ("學校服務", "管理")):
            region = page.get_by_role("region", name=caption + "表格", exact=True)
            table = region.get_by_role("table", name=caption, exact=True)
            row_header = table.get_by_role("rowheader").first
            await expect(row_header).to_be_visible()
            reading = await row_header.evaluate("""node => {
              const style = getComputedStyle(node);
              return (node.getBoundingClientRect().width - parseFloat(style.paddingLeft)
                - parseFloat(style.paddingRight)) / parseFloat(style.fontSize);
            }""")
            assert reading >= 8, f"{label}/{caption}: row title has only {reading:.2f}em of reading width"
            geometry = await region.evaluate("""node => {
              const nested = [];
              for (let child = node.querySelector('table'); child && child !== node; child = child.parentElement) {
                const overflow = getComputedStyle(child).overflowX;
                if (child.scrollWidth > child.clientWidth + 1 && !['visible', 'clip'].includes(overflow))
                  nested.push({tag: child.tagName, overflow});
              }
              return {overflow: getComputedStyle(node).overflowX, width: node.clientWidth,
                content: node.scrollWidth, left: node.scrollLeft, nested};
            }""")
            assert geometry["overflow"] in ("auto", "scroll") and geometry["content"] > geometry["width"] + 1, (
                f"{label}/{caption}: named region is not the horizontal scroll container: {geometry}"
            )
            assert not geometry["nested"], f"{label}/{caption}: nested table scroll containers: {geometry['nested']}"
            await region.focus()
            await expect(region).to_be_focused()
            handle = await region.element_handle()
            await page.keyboard.press("ArrowRight")
            await page.wait_for_function(
                "({node, start}) => node.scrollLeft > start + 1",
                arg={"node": handle, "start": geometry["left"]},
                timeout=5000,
            )
            for key in ("ArrowRight", "ArrowLeft"):
                await region.focus()
                right = key == "ArrowRight"
                edge = "({node, right}) => right ? node.scrollWidth - node.clientWidth - node.scrollLeft <= 1 : node.scrollLeft <= 1"
                for _ in range(32):
                    if await page.evaluate(edge, {"node": handle, "right": right}):
                        break
                    await page.keyboard.press(key, delay=60)
                await page.wait_for_function(edge, arg={"node": handle, "right": right}, timeout=5000)
                if right:
                    await expect(table.get_by_role("columnheader", name=last_column, exact=True)).to_be_visible()
                    last_cell = table.locator("tbody").get_by_role("row").first.get_by_role("cell").last
                    await expect(last_cell).to_be_visible()
                    contained = await last_cell.evaluate("""(node, region) => {
                      const cell = node.getBoundingClientRect(), box = region.getBoundingClientRect();
                      const left = box.left + region.clientLeft;
                      return cell.left >= left - 1 && cell.right <= left + region.clientWidth + 1;
                    }""", handle)
                    assert contained, f"{label}/{caption}: rightmost {last_column} cell is clipped after keyboard scrolling"
                    if last_column == "管理":
                        action = last_cell.get_by_role("button")
                        await expect(action).to_be_enabled()
                        await action.focus()
                        await expect(action).to_be_focused()
            returned = await region.evaluate("node => node.scrollLeft")
            assert abs(returned - geometry["left"]) <= 1, f"{label}/{caption}: keyboard did not return to the original position"
            report["checks"].append(f"{label}/{caption}: 8em row title, one named scroller, native arrows reach {last_column} and return")
    finally:
        await page.evaluate("""original => {
          document.activeElement?.blur();
          if (original.active?.isConnected) original.active.focus({preventScroll: true});
          window.scrollTo({left: original.x, top: original.y, behavior: 'instant'});
        }""", original)
        await original.dispose()


async def nav(page, title):
    group = next(name for name, sections in NAV_GROUPS.items() if title in sections)
    navigation, role = await navigation_items(page)
    if navigation is None:
        await page.get_by_role("button", name="管理選單", exact=True).click()
        navigation, role = await navigation_items(page)
        assert navigation is not None, "管理選單 did not open the navigation"
    item = navigation.get_by_role(role, name=title if role == "button" else group, exact=True, include_hidden=True)
    assert await item.evaluate("node => node.getBoundingClientRect().height >= 43.5"), "Navigation control below 44px"
    await item.click()
    await expect(item).to_have_attribute("aria-current", "page")
    if role == "button":
        await expect(item).to_have_attribute("aria-pressed", "true")
    elif NAV_GROUPS[group][0] != title:
        tab = page.get_by_role("group", name=group, exact=True).get_by_role("button", name=title, exact=True)
        assert await tab.evaluate("node => node.getBoundingClientRect().height >= 43.5"), "Section tab below 44px"
        await tab.click()
        await expect(tab).to_have_attribute("aria-pressed", "true")
    await expect(page.locator("h1")).to_be_focused()


async def capture(page, report, name):
    file = OUT / "screenshots" / name
    file.parent.mkdir(parents=True, exist_ok=True)
    await page.screenshot(path=file, full_page=True, animations="disabled")
    report["screenshots"].append(str(file.relative_to(OUT)))


async def new_page(browser, fixture, report, width=1440, height=1000):
    page = await browser.new_page(viewport=dict(width=width, height=height), locale="zh-TW", timezone_id="Asia/Taipei")
    await page.route("**/*", fixture.route)
    page.on("pageerror", lambda error: report["pageErrors"].append(str(error)))
    return page


async def scenarios(browser, report):
    fixtures = []
    for width, height in ((1440, 1000), (1100, 900), (390, 844), (320, 720)):
        for theme in ("light", "dark"):
            fixture = Fixture()
            fixtures.append(fixture)
            page = await new_page(browser, fixture, report, width, height)
            await page.goto(f"{ORIGIN}/admin?theme={theme}")
            await expect(page.get_by_role("heading", level=1, name="平台管理")).to_be_visible()
            cases = page.get_by_role("table", name="需要處理", exact=True)
            await expect(cases.get_by_role("button", name=re.compile(r"^查看店家申請：")).first).to_be_visible()
            await expect(cases.get_by_role("button", name=re.compile(r"^查看掛靠申請：")).first).to_be_visible()
            # Queue counts are not shown on the overview; pending work is listed as rows.
            await expect(page.get_by_text(re.compile(r"\d+ 件待處理"))).to_have_count(0)
            await check_layout(page, report, f"{width}-{theme}/overview")
            if width in (320, 390):
                await check_overview_table_scroll(page, report, f"{width}-{theme}/overview")
            await capture(page, report, f"overview-{width}-{theme}.png")
            for title, section in (("學校申請", "school-review"), ("店家申請", "merchants"),
                                   ("課班掛靠", "affiliation"), ("社群檢舉", "reports"),
                                   ("學校", "schools"), ("店家目錄", "merchant-directory"),
                                   ("學校資料來源", "data-sources"), ("校園公告", "campus-announcements"),
                                   ("課程認證", "course-verifications"), ("公開看板", "boards"),
                                   ("失物", "lost-found"), ("社團", "clubs"), ("活動", "events"),
                                   ("稽核紀錄", "audit")):
                await nav(page, title)
                await expect(page).to_have_url(re.compile(r"/admin#" + section))
                await check_layout(page, report, f"{width}-{theme}/{section}")
            await page.close()

    # An application becomes an open school on one path: approve, assign, open.
    fixture = Fixture()
    fixtures.append(fixture)
    page = await new_page(browser, fixture, report, 390, 844)
    await page.goto(f"{ORIGIN}/admin")
    await page.get_by_role("button", name="查看學校申請：山川大學", exact=True).click()
    await expect(page.get_by_role("heading", level=1, name="學校接入申請")).to_be_visible()
    application = page.get_by_role("article", name="山川大學的學校申請", exact=True)
    await application.get_by_role("button", name="核准並建立學校", exact=True).click()
    assert not fixture.writes, "Choosing approval must not write before confirmation"
    await expect(application.get_by_label("審核理由", exact=True)).to_have_value("申請資料核對無誤，同意建立學校。")
    await capture(page, report, "school-confirm-390-light.png")
    await application.get_by_role("button", name="確認核准", exact=True).click()
    receipt = page.get_by_role("region", name="學校審核結果", exact=True)
    await receipt.get_by_role("button", name="繼續設定山川大學", exact=True).click()
    await expect(page).to_have_url(ORIGIN + "/admin#schools/school-c")
    await expect(page.get_by_role("heading", name="山川大學", exact=True)).to_be_visible()
    open_school = page.get_by_role("button", name="開通學校", exact=True)
    await expect(open_school).to_be_disabled()
    account = page.get_by_label("對方的 Google 登入信箱", exact=True)
    await account.fill("never-signed-in@example.test")
    await page.get_by_role("button", name="新增人員", exact=True).click()
    await expect(page.get_by_role("alert").filter(has_text="請對方先到登入頁用這個 Google 帳號登入一次")).to_be_visible()
    report["checks"].append("Adding someone who never signed in explains what they must do first")
    await account.fill("school-admin@example.test")
    await page.get_by_role("button", name="新增人員", exact=True).click()
    await expect(page.get_by_text("已將這個帳號設為山川大學的學校管理員。", exact=True)).to_be_visible()
    await expect(page.get_by_role("cell", name="合成校方管理員", exact=True)).to_be_visible()
    await expect(page.get_by_role("heading", name="校方人員怎麼登入", exact=True)).to_be_visible()
    binds = [item for item in fixture.writes if item["path"].endswith("people/bind") and item["status"] == 200]
    assert len(binds) == 1 and binds[0]["body"]["tenantId"] == "school-c" and binds[0]["body"]["role"] == "school_admin"
    await capture(page, report, "school-hub-after-bind-390-light.png")
    await expect(open_school).to_be_enabled()
    await open_school.click()
    confirm_open = page.get_by_role("button", name="確定開通學校", exact=True)
    await expect(confirm_open).to_be_disabled()
    assert not [item for item in fixture.writes if item["path"].endswith("/open")], "Opening must wait for the review check"
    await page.get_by_role("checkbox", name="我已核對內容", exact=True).check()
    await confirm_open.click()
    opened = page.get_by_role("status", name="學校已開通", exact=True)
    await expect(opened).to_be_visible()
    await expect(opened.get_by_text("待開通 → 已開通", exact=True)).to_be_visible()
    assert next(row for row in fixture.schools if row["tenantId"] == "school-c")["lifecycle"] == "open"
    report["checks"].append("Application → school page → administrator → open, without a second place to open a school")
    await page.close()

    # An operator can add a school without waiting for an application.
    fixture = Fixture()
    fixtures.append(fixture)
    page = await new_page(browser, fixture, report)
    await page.goto(f"{ORIGIN}/admin#schools")
    await page.get_by_role("button", name="新增學校", exact=True).click()
    await expect(page).to_have_url(ORIGIN + "/admin#schools?create=1")
    await page.get_by_role("button", name="核對內容", exact=True).click()
    await expect(page.get_by_role("heading", name="請修正學校資料", exact=True)).to_be_visible()
    await expect(page.get_by_role("button", name="建立學校", exact=True)).to_have_count(0)
    assert not fixture.writes, "An incomplete school must not be submitted"
    await page.get_by_label("學校名稱", exact=True).fill("晨星大學")
    await page.get_by_label("學校代號", exact=True).fill("morning-star")
    await page.get_by_label("學校信箱網域", exact=True).fill("staff@morning-star.example.test")
    await page.get_by_label("校方聯絡人", exact=True).fill("合成聯絡人")
    await page.get_by_label("聯絡信箱", exact=True).fill("contact@morning-star.example.test")
    await capture(page, report, "school-create-1440-light.png")
    await page.get_by_role("button", name="核對內容", exact=True).click()
    await expect(page.get_by_role("heading", name="確認新增學校", exact=True)).to_be_visible()
    await expect(page.get_by_role("button", name="建立學校", exact=True)).to_be_disabled()
    assert not fixture.writes, "Reviewing a new school must not write before confirmation"
    await page.get_by_role("checkbox", name="我已核對內容", exact=True).check()
    await page.get_by_role("button", name="建立學校", exact=True).click()
    await expect(page).to_have_url(ORIGIN + "/admin#schools/morning-star")
    await expect(page.get_by_role("heading", name="晨星大學", exact=True)).to_be_visible()
    await expect(page.get_by_role("heading", name="開通進度", exact=True)).to_be_visible()
    assert [row["path"].removeprefix("/api/platform-admin/") for row in fixture.writes] == [
        "school-applications", "school-applications/soa_99999999-9999-4999-8999-999999999999/decision"]
    assert fixture.writes[0]["body"]["proposedEmailDomain"] == "morning-star.example.test"
    assert fixture.writes[1]["body"]["decision"] == "approve"
    await capture(page, report, "school-created-1440-light.png")
    report["checks"].append("Operator adds a school directly and lands on its setup page")

    # Roles can be changed and people suspended, but never the last administrator.
    account = page.get_by_label("對方的 Google 登入信箱", exact=True)
    await account.fill("first-admin@example.test")
    await page.get_by_role("button", name="新增人員", exact=True).click()
    await expect(page.get_by_role("button", name="改為職員合成校方管理員", exact=True)).to_be_disabled()
    await expect(page.get_by_role("button", name="停用合成校方管理員", exact=True)).to_be_disabled()
    await account.fill("second@example.test")
    await page.get_by_role("button", name="新增人員", exact=True).click()
    await page.get_by_role("button", name="設為管理員合成校方人員 2", exact=True).click()
    await expect(page.get_by_text("合成校方人員 2現在是學校管理員。", exact=True)).to_be_visible()
    await page.get_by_role("button", name="停用合成校方管理員", exact=True).click()
    writes_before = len(fixture.writes)
    await expect(page.get_by_role("button", name="確定停用", exact=True)).to_be_visible()
    assert len(fixture.writes) == writes_before, "Suspending must ask before writing"
    await page.get_by_role("button", name="確定停用", exact=True).click()
    await expect(page.get_by_text("已停用合成校方管理員，對方暫時不能使用校方功能。", exact=True)).to_be_visible()
    await expect(page.get_by_role("button", name="恢復合成校方管理員", exact=True)).to_be_visible()
    await capture(page, report, "school-people-actions-1440-light.png")
    report["checks"].append("School people: promote, suspend with confirmation, last administrator protected")
    await page.close()

    # The service cannot reopen a closed school, so the page must not offer a button that always fails.
    fixture = Fixture()
    fixture.schools[0]["lifecycle"] = "suspended"
    fixtures.append(fixture)
    page = await new_page(browser, fixture, report, 1440, 1000)
    await page.goto(f"{ORIGIN}/admin#schools/school-a")
    await expect(page.get_by_role("heading", name="已關閉的學校", exact=True)).to_be_visible()
    await expect(page.get_by_role("heading", name="目前無法重新開通學校", exact=True)).to_be_visible()
    await expect(page.get_by_role("button", name="開通學校", exact=True)).to_have_count(0)
    await expect(page.get_by_role("button", name="關閉學校", exact=True)).to_have_count(0)
    assert not fixture.writes
    await capture(page, report, "school-closed-1440-light.png")
    report["checks"].append("A closed school says it cannot be reopened and offers no action that would fail")
    await page.close()

    # When the deployed API can reopen, the same page offers it, with a reason, and follows the school back to open.
    fixture = Fixture()
    fixture.capabilities = ["school-reopen", "merchant-onboarding", "merchant-application-on-behalf"]
    fixture.schools[0]["lifecycle"] = "suspended"
    fixtures.append(fixture)
    page = await new_page(browser, fixture, report, 1440, 1000)
    await page.goto(f"{ORIGIN}/admin#schools/school-a")
    await expect(page.get_by_role("heading", name="已關閉的學校", exact=True)).to_be_visible()
    await expect(page.get_by_role("heading", name="目前無法重新開通學校", exact=True)).to_have_count(0)
    await page.get_by_role("button", name="重新開通學校", exact=True).click()
    assert not fixture.writes, "Reopening must ask for a reason before writing"
    await expect(page.get_by_role("button", name="確定重新開通學校", exact=True)).to_be_disabled()
    await page.get_by_label("操作原因", exact=True).fill("校方已補齊資料，恢復服務。")
    await expect(page.get_by_role("button", name="確定重新開通學校", exact=True)).to_be_disabled()
    await page.get_by_role("checkbox", name="我已核對內容", exact=True).check()
    await capture(page, report, "school-reopen-confirm-1440-light.png")
    await page.get_by_role("button", name="確定重新開通學校", exact=True).click()
    reopened = page.get_by_role("status", name="學校已重新開通", exact=True)
    await expect(reopened).to_be_visible()
    await expect(reopened.get_by_text("已關閉 → 已開通", exact=True)).to_be_visible()
    await expect(page.get_by_role("heading", name="關閉學校", exact=True)).to_be_visible()
    await expect(page.get_by_text("之後需要恢復時，可以在這一頁重新開通。")).to_be_visible()
    assert fixture.schools[0]["lifecycle"] == "open"
    assert [row["path"] for row in fixture.writes] == ["/api/platform-admin/schools/school-a/reopen"]
    report["checks"].append("With API support a closed school is reopened from its own page, with a recorded reason")

    # Opening a school for store applications, then filing one for a store that cannot do it itself.
    await page.goto(f"{ORIGIN}/admin#schools/school-b")
    stores = page.get_by_role("region", name="店家進駐", exact=True)
    await expect(stores.get_by_text("尚未開放申請", exact=True)).to_be_visible()
    await stores.get_by_label("給店家的說明", exact=True).fill("歡迎校內攤商與餐廳櫃位。")
    await stores.get_by_role("button", name="開放店家申請", exact=True).click()
    save_onboarding = stores.get_by_role("button", name="儲存進駐設定", exact=True)
    await expect(save_onboarding).to_be_disabled()
    assert fixture.onboarding["school-b"]["open"] is not True, "Opening store applications must wait for the review check"
    await stores.get_by_role("checkbox", name="我已核對內容", exact=True).check()
    await save_onboarding.click()
    await expect(stores.get_by_text("已開放店家申請。店家現在可以在進駐頁選擇海風大學。", exact=True)).to_be_visible()
    await expect(stores.get_by_text("開放申請中", exact=True)).to_be_visible()
    assert fixture.onboarding["school-b"]["open"] is True
    assert fixture.onboarding["school-b"]["note"] == "歡迎校內攤商與餐廳櫃位。"
    await capture(page, report, "school-store-onboarding-1440-light.png")
    report["checks"].append("A school is opened for store applications on its own page")
    await page.close()

    page = await new_page(browser, fixture, report, 390, 844)
    await page.goto(f"{ORIGIN}/admin#merchants")
    await expect(page.get_by_text("目前開放店家申請的學校：青禾科技大學、海風大學。")).to_be_visible()
    filing = page.get_by_role("region", name="代店家送出申請", exact=True)
    await filing.get_by_role("button", name="替店家填寫申請", exact=True).click()
    await filing.get_by_label("店家的 Google 登入信箱", exact=True).fill("never-signed-in@example.test")
    await filing.get_by_label("申請的學校", exact=True).select_option("school-b")
    await filing.get_by_label("校區／營運區域", exact=True).select_option("main")
    await filing.get_by_label("登記名稱／負責單位", exact=True).fill("合成餐飲有限公司")
    await filing.get_by_label("對外品牌名稱", exact=True).fill("海風便當")
    await filing.get_by_label("門市／櫃位名稱", exact=True).fill("海風便當學餐店")
    await filing.get_by_label("實際營業地址或校內位置", exact=True).fill("學生餐廳一樓")
    await filing.get_by_label("聯絡人", exact=True).fill("合成店主")
    await filing.get_by_label("聯絡信箱", exact=True).fill("owner@example.test")
    await filing.get_by_label("聯絡電話", exact=True).fill("0900000000")
    await check_layout(page, report, "390-light/merchant-on-behalf")
    await capture(page, report, "merchant-on-behalf-390-light.png")
    await file_on_behalf(filing, fixture)
    await expect(filing.get_by_role("alert").filter(has_text="請店家先到登入頁用這個 Google 帳號登入一次")).to_be_visible()
    await expect(filing.get_by_label("門市／櫃位名稱", exact=True)).to_have_value("海風便當學餐店")
    await filing.get_by_label("店家的 Google 登入信箱", exact=True).fill("owner@example.test")
    await file_on_behalf(filing, fixture)
    await expect(filing.get_by_role("status").filter(has_text="已替「海風便當／海風便當學餐店」送出申請")).to_be_visible()
    await expect(page.get_by_role("article", name="海風便當／海風便當學餐店正式申請", exact=True)).to_be_visible()
    filed = [row for row in fixture.writes if row["path"].endswith("/on-behalf")]
    assert [row["status"] for row in filed] == [404, 200] and filed[1]["body"]["tenantId"] == "school-b"
    report["checks"].append("An operator files a store application under the store's own account; an account that never signed in is explained")
    await page.close()

    fixture = Fixture()
    fixtures.append(fixture)
    page = await new_page(browser, fixture, report)
    await page.goto(f"{ORIGIN}/admin")
    await page.get_by_role("button", name="查看學校申請：山川大學", exact=True).click()
    await expect(page).to_have_url(ORIGIN + "/admin#school-review/" + SCHOOL_APPLICATION)
    await expect(page.get_by_role("heading", name="申請詳情", exact=True)).to_be_visible()
    await page.go_back()
    await expect(page.get_by_role("heading", level=1, name="平台管理")).to_be_visible()
    await page.get_by_role("button", name="查看店家申請：青禾咖啡", exact=True).click()
    await expect(page).to_have_url(ORIGIN + "/admin#merchants/interest%3A" + MERCHANT_INTEREST)
    await expect(page.get_by_role("button", name="核准意向", exact=True)).to_be_visible()
    await expect(page.get_by_role("button", name="核准這家店", exact=True)).to_have_count(0)
    await page.go_back()
    await page.get_by_role("button", name="繼續開通海風大學", exact=True).click()
    await expect(page).to_have_url(ORIGIN + "/admin#schools/school-b")
    report["checks"].append("Overview rows open the exact review or school; browser Back returns to the work queue")
    await page.close()

    fixture = Fixture()
    fixture.failed_reads.add("/api/platform-admin/merchants")
    fixtures.append(fixture)
    page = await new_page(browser, fixture, report, 390, 844)
    await page.goto(f"{ORIGIN}/admin")
    merchant_queue = page.get_by_role("region", name="店家申請", exact=True)
    pending = page.get_by_role("table", name="需要處理", exact=True)
    await expect(merchant_queue.get_by_role("alert")).to_be_visible()
    await expect(pending.get_by_role("button", name=re.compile(r"^查看店家申請："))).to_have_count(0)
    await expect(page.get_by_text("目前沒有需要處理的案件", exact=True)).to_have_count(0)
    await expect(page.get_by_text("目前沒有待審核的店家申請。", exact=True)).to_have_count(0)
    fixture.failed_reads.clear()
    await merchant_queue.get_by_role("button", name="重試店家申請", exact=True).click()
    await expect(merchant_queue).to_have_count(0)
    await expect(pending.get_by_role("button", name="查看店家申請：青禾咖啡", exact=True)).to_be_visible()
    report["checks"].append("A failed queue read shows an alert and retries independently instead of reporting zero work")
    await capture(page, report, "queue-recovered-390-light.png")
    await page.close()

    fixture = Fixture()
    fixtures.append(fixture)
    page = await new_page(browser, fixture, report, 390, 844)
    await page.goto(f"{ORIGIN}/admin#schools/school-a")
    account = page.get_by_label("對方的 Google 登入信箱", exact=True)
    await expect(account).to_be_disabled()
    await start_proxy(page, fixture)
    await expect(account).to_be_enabled()
    await account.fill("operator-bound-admin@example.test")
    await page.get_by_role("button", name="新增人員", exact=True).click()
    await expect(page.get_by_text("已將這個帳號設為青禾科技大學的學校管理員。", exact=True)).to_be_visible()
    await page.get_by_role("button", name="結束代操作", exact=True).click()
    writes_before = len(fixture.writes)
    confirm_end = page.get_by_role("button", name="確認結束代操作", exact=True)
    await expect(confirm_end).to_be_disabled()
    assert len(fixture.writes) == writes_before, "Ending proxy access must wait for confirmation"
    await page.get_by_role("checkbox", name="我已核對內容", exact=True).check()
    await confirm_end.click()
    ended = page.get_by_role("status", name="代操作已結束", exact=True)
    await expect(ended.get_by_text("學校資料恢復唯讀", exact=True)).to_be_visible()
    await expect(account).to_be_disabled()
    await ended.get_by_role("button", name="完成", exact=True).click()
    await expect(page.get_by_role("button", name="開始代操作", exact=True)).to_be_enabled()
    await expect(page).to_have_url(ORIGIN + "/admin#schools/school-a")
    assert [row["path"] for row in fixture.writes] == [
        "/api/platform-admin/schools/school-a/proxy/start",
        "/api/platform-admin/people/bind",
        "/api/platform-admin/schools/school-a/proxy/end",
    ]
    report["checks"].append("An open school starts limited proxy access, adds a person, and ends access on the school page")
    await capture(page, report, "school-proxy-ended-390-light.png")
    await page.close()

    # Saved links to retired screens must land on the place that replaced them.
    for old_path, expected_hash, heading in (
        ("/admin/ops?tab=merchants", "#merchants", None),
        ("/admin/ops?tab=people&school=school-b", "#schools/school-b", "海風大學"),
        ("/admin/ops?tab=people&tenantId=school-b", "#schools/school-b", "海風大學"),
        ("/admin#people/school-b", "#schools/school-b", "海風大學"),
        ("/admin#announcements/school-b", "#schools/school-b", "海風大學"),
        ("/admin/ops#affiliation", "#affiliation", None),
        ("/admin/school-review", "#school-review", None),
    ):
        fixture = Fixture()
        fixtures.append(fixture)
        page = await new_page(browser, fixture, report, 390, 844)
        await page.goto(ORIGIN + old_path)
        await expect(page).to_have_url(ORIGIN + "/admin" + expected_hash)
        await expect(page.get_by_text("完整管理台", exact=True)).to_have_count(0)
        if heading:
            await expect(page.get_by_role("heading", name=heading, exact=True)).to_be_visible()
        report["checks"].append(f"Saved link still reaches its work: {old_path}")
        await page.close()

    fixture = Fixture()
    fixtures.append(fixture)
    page = await new_page(browser, fixture, report, 320, 720)
    await page.goto(f"{ORIGIN}/admin?theme=dark#merchants")
    merchant_application = fixture.merchant_applications[0]
    merchant = page.get_by_role(
        "article",
        name=f"{merchant_application['brandName']}／{merchant_application['locationName']}正式申請",
        exact=True,
    )
    await expect(page.get_by_role("button", name="開啟申請詳情", exact=True)).to_have_count(0)
    await merchant.get_by_role("button", name="核准這家店", exact=True).click()
    await expect(merchant.get_by_label("審核理由", exact=True)).to_be_focused()
    assert not fixture.writes, "Merchant approval must first show a confirmation form"
    await check_layout(page, report, "320-dark/merchant-confirmation")
    await capture(page, report, "merchant-confirm-320-dark.png")
    await merchant.get_by_role("button", name="確認核准", exact=True).click()
    approval_notice = page.get_by_role("status").filter(has_text="已核准這家店。")
    await expect(approval_notice).to_be_visible()
    await expect(approval_notice).to_have_text(
        "已核准這家店。請通知店家：用申請時使用的帳號登入 nuni，"
        "到「我的門市」頁（/merchant/workspace?view=locations）繼續開店設定。"
    )
    await expect(page.get_by_role("heading", name="店家怎麼加入與登入", exact=True)).to_be_visible()
    await expect(page.get_by_text("目前開放店家申請的學校：青禾科技大學")).to_be_visible()
    await expect(page.get_by_role("button", name="複製店家申請頁網址", exact=True)).to_be_visible()
    assert len(fixture.writes) == 1
    assert fixture.writes[0]["body"]["expectedVersion"] == 3
    report["checks"].append("Merchant review confirms once with the current version and says how the store signs in")
    await page.close()

    # The directory changes what students see; an open school needs proxy access first.
    fixture = Fixture()
    fixtures.append(fixture)
    page = await new_page(browser, fixture, report)
    await page.goto(f"{ORIGIN}/admin#merchant-directory")
    await expect(page.get_by_text("有 2 筆店家申請等待審核。")).to_be_visible()
    writes_before = len(fixture.writes)
    await page.get_by_role("button", name="調整圖書館旁餐車的服務方式", exact=True).click()
    await page.get_by_role("switch", name="圖書館旁餐車公開於店家目錄", exact=True).set_checked(False)
    await page.get_by_role("button", name="確認內容", exact=True).click()
    assert len(fixture.writes) == writes_before, "Reviewing a store change must not write"
    await page.get_by_role("checkbox", name="我已核對內容", exact=True).check()
    await page.get_by_role("button", name="確認調整", exact=True).click()
    await expect(page.get_by_role("alert").filter(has_text="請先開始代操作")).to_be_visible()
    assert fixture.catalog[0]["published"] is True
    await capture(page, report, "merchant-directory-needs-proxy-1440-light.png")
    await page.get_by_role("button", name="到青禾科技大學開始代操作", exact=True).click()
    await expect(page).to_have_url(ORIGIN + "/admin#schools/school-a")
    await start_proxy(page, fixture)
    await nav(page, "店家目錄")
    await adjust_store(page, "圖書館旁餐車", published=False)
    await expect(page.get_by_text("「圖書館旁餐車」已下架，學生暫時看不到。", exact=True)).to_be_visible()
    await expect(page.get_by_test_id("merchant-catalog-done")).to_be_visible()
    await page.get_by_role("button", name="返回店家目錄", exact=True).click()
    await adjust_store(page, "圖書館旁餐車", mode="full")
    await expect(page.get_by_text("已更新「圖書館旁餐車」的服務方式。", exact=True)).to_be_visible()
    assert fixture.catalog[0]["published"] is False and fixture.catalog[0]["merchantMode"] == "full"
    await capture(page, report, "merchant-directory-1440-light.png")
    report["checks"].append("Store directory: proxy requirement is explained, then unpublish and service mode are saved")
    await page.close()

    # Keyboard access, return location, and school draft protection.
    fixture = Fixture()
    fixtures.append(fixture)
    page = await new_page(browser, fixture, report)
    await page.goto(f"{ORIGIN}/admin#schools/school-b")
    await expect(page.get_by_label("學校名稱", exact=True)).to_have_value("海風大學")
    await page.get_by_label("學校名稱", exact=True).fill("尚未儲存的學校名稱")
    dialogs = []

    async def decline(dialog):
        dialogs.append(dialog.message)
        await dialog.dismiss()

    page.on("dialog", decline)
    navigation, role = await navigation_items(page)
    assert navigation is not None, "Management navigation is unavailable for draft protection"
    await navigation.get_by_role(role, name="學校申請" if role == "button" else "資格審核", exact=True).click()
    await expect(page.get_by_label("學校名稱", exact=True)).to_have_value("尚未儲存的學校名稱")
    assert dialogs and "尚未儲存" in dialogs[-1]
    assert not fixture.writes
    report["checks"].append("Navigation cancellation preserves the selected school and unsaved form without writing")
    await page.get_by_label("學校名稱", exact=True).fill("海風大學")
    audit = navigation.get_by_role(role, name="稽核紀錄", exact=True)
    await audit.focus()
    await page.keyboard.press("Enter")
    await expect(audit).to_have_attribute("aria-current", "page")
    skip = page.get_by_role("link", name=link_name("跳到主要內容"))
    await skip.focus()
    await page.keyboard.press("Enter")
    await expect(page.locator("#page-content")).to_be_focused()
    await expect(page).to_have_url(ORIGIN + "/admin#audit")
    report["checks"].append("Keyboard Enter activates navigation; skip link focuses main without replacing workbench location")
    await page.close()

    # Revocation during an active view must hide private data and disable every write.
    fixture = Fixture()
    fixtures.append(fixture)
    page = await new_page(browser, fixture, report)
    await page.goto(f"{ORIGIN}/admin#merchants")
    await page.get_by_role("button", name="核准這家店", exact=True).click()
    await page.get_by_label("審核理由", exact=True).fill("尚未送出的審核理由")
    await page.evaluate("window.__adminFixtureSession({loading:true})")
    await expect(page.get_by_label("審核理由", exact=True)).not_to_be_visible()
    await page.evaluate("window.__adminFixtureSession({loading:false,session:null})")
    await expect(page.get_by_text("請先登入管理員帳號", exact=True)).to_be_visible()
    assert not fixture.writes
    report["checks"].append("Session recheck and logout hide the active review and prevent stale confirmation")
    await page.close()

    for role in ("guest", "member", "school-admin"):
        fixture = Fixture(role)
        fixtures.append(fixture)
        page = await new_page(browser, fixture, report)
        await page.goto(f"{ORIGIN}/admin?role={role}#merchants")
        await expect(page.get_by_text("請先登入管理員帳號" if role == "guest" else "目前帳號沒有管理權限", exact=True)).to_be_visible()
        # Only someone who holds a school role has a school page to go to.
        school_page = page.get_by_role("link", name=link_name("前往學校管理頁"))
        if role == "school-admin":
            await expect(school_page).to_have_attribute("href", "/school/admin")
        else:
            await expect(school_page).to_have_count(0)
        assert not fixture.requests
        report["checks"].append(f"{role} never requests management data")
        await page.close()

    # The school's own administrator signs in with Google and manages their people.
    for width, height in ((1440, 1000), (390, 844)):
        fixture = Fixture("school-admin")
        fixture.schools[1]["peopleCount"] = 1
        fixture.bind("school-b", dict(email="me@example.test", role="school_admin", idempotencyKey="fixture-seed"))
        fixtures.append(fixture)
        page = await new_page(browser, fixture, report, width, height)
        await page.goto(f"{ORIGIN}/school/admin?role=school-admin")
        await expect(page.get_by_role("heading", level=1, name="校方工作台")).to_be_visible()
        await expect(page.get_by_text("海風大學", exact=True)).to_be_visible()
        status = page.get_by_role("region", name="服務狀態", exact=True)
        await expect(status.get_by_role("definition")).to_have_text(["尚未開通"])
        # The page intro and role eyebrow were removed in the 2026.12 design.
        await expect(page.get_by_text("你的身分：學校管理員")).to_have_count(0)
        await expect(page.get_by_role("heading", name="這一頁可以做什麼", exact=True)).to_have_count(0)
        overflow = await page.evaluate("document.documentElement.scrollWidth > innerWidth + 1")
        assert not overflow, f"school-admin-home-{width}: horizontal overflow"
        await capture(page, report, f"school-admin-home-{width}-light.png")
        # People are managed on their own page, reached from the workbench.
        await page.get_by_role("list", name="校務管理", exact=True).get_by_role("link", name="學校成員", exact=True).click()
        await expect(page).to_have_url(re.compile(r"/school/admin/members"))
        await expect(page.get_by_role("heading", level=1, name="成員與權限")).to_be_visible()
        await page.get_by_label("對方的 Google 登入信箱", exact=True).fill("colleague@example.test")
        await page.get_by_label("角色", exact=True).select_option("school_staff")
        await page.get_by_role("button", name="新增人員", exact=True).click()
        await expect(page.get_by_text("已將這個帳號加入海風大學的學校職員。", exact=True)).to_be_visible()
        await expect(page.get_by_role("cell", name="colleague@example.test", exact=True)).to_be_visible()
        assert fixture.writes[-1]["path"] == "/api/school-admin/people/bind"
        assert fixture.writes[-1]["body"]["role"] == "school_staff"
        overflow = await page.evaluate("document.documentElement.scrollWidth > innerWidth + 1")
        assert not overflow, f"school-admin-{width}: horizontal overflow"
        await capture(page, report, f"school-admin-{width}-light.png")
        await page.close()
    report["checks"].append("School administrator signs in on /school/admin and adds a colleague to their own school")

    # With API support a role is held for someone who has not signed in yet: asked first, listed, cancellable.
    fixture = Fixture()
    fixture.capabilities = ["school-invites"]
    fixtures.append(fixture)
    page = await new_page(browser, fixture, report, 1440, 1000)
    await page.goto(f"{ORIGIN}/admin#schools/school-b")
    staff = page.get_by_role("region", name="校方人員", exact=True)
    await expect(staff.get_by_text("對方還沒登入過也可以：系統會問你要不要先保留身分，等對方第一次登入後生效。")).to_be_visible()
    await staff.get_by_label("對方的 Google 登入信箱", exact=True).fill("never-signed-in-dean@example.test")
    await staff.get_by_role("button", name="新增人員", exact=True).click()
    await expect(staff.get_by_text("never-signed-in-dean@example.test 還沒有登入過 nuni，所以現在不能直接新增。")).to_be_visible()
    await expect(staff.get_by_text("可以先保留這個學校管理員身分")).to_be_visible()
    assert [row["status"] for row in fixture.writes] == [404], "Holding a role must wait for the operator's choice"
    await capture(page, report, "school-invite-offer-1440-light.png")
    await staff.get_by_role("button", name="保留身分，等對方登入", exact=True).click()
    await expect(staff.get_by_text(re.compile(r"^已保留 never-signed-in-dean@example\.test 的學校管理員身分。"))).to_be_visible()
    waiting = staff.get_by_role("group", name="等待對方第一次登入", exact=True)
    await expect(waiting.get_by_role("cell", name="never-signed-in-dean@example.test", exact=True)).to_be_visible()
    await expect(waiting.get_by_role("cell", name="學校管理員", exact=True)).to_be_visible()
    assert fixture.writes[-1] == dict(
        path="/api/platform-admin/school-invites", status=200,
        body=dict(email="never-signed-in-dean@example.test", role="school_admin", idempotencyKey=fixture.writes[-1]["body"]["idempotencyKey"]))
    # A held role is not an administrator yet, so the school still cannot be opened.
    await expect(page.get_by_role("button", name="開通學校", exact=True)).to_be_disabled()
    await capture(page, report, "school-invite-pending-1440-light.png")
    await waiting.get_by_role("button", name="取消保留never-signed-in-dean@example.test", exact=True).click()
    assert len(fixture.writes) == 2, "Cancelling must be confirmed first"
    await waiting.get_by_role("button", name="確定取消保留", exact=True).click()
    await expect(staff.get_by_text("已取消保留 never-signed-in-dean@example.test 的身分。", exact=True)).to_be_visible()
    await expect(staff.get_by_role("group", name="等待對方第一次登入", exact=True)).to_have_count(0)
    assert fixture.invites["school-b"] == [] and fixture.writes[-1]["path"].endswith("/school-invites/school-b/invite-1/revoke")
    report["checks"].append("With API support an operator holds a school role for an address that has not signed in, after confirming, and can cancel it")
    await page.close()

    fixture = Fixture("school-admin")
    fixture.capabilities = ["school-invites"]
    fixture.bind("school-b", dict(email="me@example.test", role="school_admin", idempotencyKey="fixture-seed"))
    fixtures.append(fixture)
    page = await new_page(browser, fixture, report, 390, 844)
    await page.goto(f"{ORIGIN}/school/admin/members?role=school-admin")
    await page.get_by_label("對方的 Google 登入信箱", exact=True).fill("never-signed-in-clerk@example.test")
    await page.get_by_label("角色", exact=True).select_option("school_staff")
    await page.get_by_role("button", name="新增人員", exact=True).click()
    await page.get_by_role("button", name="保留身分，等對方登入", exact=True).click()
    await expect(page.get_by_text(re.compile(r"^已保留 never-signed-in-clerk@example\.test 的學校職員身分。"))).to_be_visible()
    waiting = page.get_by_role("group", name="等待對方第一次登入", exact=True)
    await expect(waiting.get_by_role("cell", name="never-signed-in-clerk@example.test", exact=True)).to_be_visible()
    assert [row["path"].removeprefix("/api/school-admin/") for row in fixture.writes] == ["people/bind", "invites"]
    assert fixture.invites["school-b"][0]["role"] == "school_staff"
    overflow = await page.evaluate("document.documentElement.scrollWidth > innerWidth + 1")
    assert not overflow, "school-admin-invite-390: horizontal overflow"
    await capture(page, report, "school-admin-invite-390-light.png")
    report["checks"].append("With API support the school's own administrator holds a role for a colleague who has not signed in")
    await page.close()

    # With API support the school's own administrator also edits the school and its stores.
    fixture = Fixture("school-admin")
    fixture.capabilities = ["school-detail", "school-merchants"]
    fixture.bind("school-b", dict(email="me@example.test", role="school_admin", idempotencyKey="fixture-seed"))
    fixture.catalog.append(dict(
        tenantId="school-b", tenantName="海風大學", locationId="food-location-b",
        locationName="海風便當學餐店", merchantMode="full", merchantModeLabel="完整服務",
        sourceLabel="店家申請", sourceUpdatedAt=STAMP, published=True,
        locationStatus="open", publicAccess=True))
    fixtures.append(fixture)
    page = await new_page(browser, fixture, report, 390, 844)
    await page.goto(f"{ORIGIN}/school/admin/settings?role=school-admin")
    await expect(page.get_by_role("heading", level=1, name="設定")).to_be_visible()
    settings = page.get_by_role("region", name="學校資料與服務", exact=True)
    await expect(settings.get_by_label("學校名稱", exact=True)).to_have_value("海風大學")
    await settings.get_by_label("學校名稱", exact=True).fill("海風大學（濱海校區）")
    await settings.get_by_role("button", name="儲存學校資料", exact=True).click()
    await expect(settings.get_by_role("status", name="本校資料已儲存", exact=True)).to_be_visible()
    # The saved name appears in the school summary and in the receipt.
    await expect(page.get_by_text("海風大學（濱海校區）", exact=True).first).to_be_visible()
    await expect(page.get_by_text("海風大學", exact=True)).to_have_count(0)
    await settings.get_by_label("校園點餐", exact=True).check()
    await settings.get_by_role("button", name="儲存服務設定", exact=True).click()
    save_modules = settings.get_by_role("button", name="確認儲存", exact=True)
    await expect(save_modules).to_be_disabled()
    assert fixture.schools[1]["modules"]["food"] is False, "Service changes must wait for the review check"
    await settings.get_by_role("checkbox", name="我已核對內容", exact=True).check()
    await save_modules.click()
    await expect(settings.get_by_role("status", name="本校服務設定已儲存", exact=True)).to_be_visible()
    assert fixture.schools[1]["displayName"] == "海風大學（濱海校區）" and fixture.schools[1]["modules"]["food"] is True
    school_stores = page.get_by_role("region", name="校內店家", exact=True)
    await adjust_store(school_stores, "海風便當學餐店", published=False)
    await expect(school_stores.get_by_text("「海風便當學餐店」已下架，學生暫時看不到。", exact=True)).to_be_visible()
    assert fixture.catalog[-1]["published"] is False
    await expect(school_stores.get_by_text("圖書館旁餐車")).to_have_count(0)
    assert [row["path"].removeprefix("/api/school-admin/") for row in fixture.writes] == [
        "school/profile", "school/modules", "merchants/food-location-b/publish"]
    overflow = await page.evaluate("document.documentElement.scrollWidth > innerWidth + 1")
    assert not overflow, "school-admin-settings-390: horizontal overflow"
    await capture(page, report, "school-admin-settings-390-light.png")
    report["checks"].append("With API support the school's administrator edits the school's name, services and its own stores")
    await page.close()

    fixture = Fixture("guest")
    fixtures.append(fixture)
    page = await new_page(browser, fixture, report, 390, 844)
    await page.goto(f"{ORIGIN}/school/admin?role=guest")
    await expect(page.get_by_role("link", name=link_name("用 Google 帳號登入"))).to_be_visible()
    assert not fixture.requests
    await page.close()
    fixture = Fixture("member")
    fixtures.append(fixture)
    page = await new_page(browser, fixture, report, 390, 844)
    await page.goto(f"{ORIGIN}/school/admin?role=member")
    await expect(page.get_by_role("heading", name="目前無法使用校方管理", exact=True)).to_be_visible()
    await expect(page.get_by_role("button", name="重新確認帳號", exact=True)).to_have_accessible_description(
        "請使用具有本校管理員或職員身分的帳號")
    await capture(page, report, "school-admin-no-role-390-light.png")
    report["checks"].append("Signed-out visitors are asked to sign in; accounts without a school role are told which account to use")
    await page.close()

    assert not report["pageErrors"], report["pageErrors"]
    for fixture in fixtures:
        assert not fixture.errors, fixture.errors
    report["syntheticWrites"] = sum(len(fixture.writes) for fixture in fixtures)
    report["syntheticReads"] = sum(sum(row["method"] == "GET" for row in fixture.requests) for fixture in fixtures)


async def main():
    OUT.mkdir(parents=True, exist_ok=True)
    report = dict(scope="Production admin components/CSS, synthetic session and API, fixture site shell",
                  status="building", checks=[], screenshots=[], pageErrors=[], errors=[])
    # Do not leave a previous successful report beside a newly failed build.
    (OUT / "report.json").write_text(json.dumps(report, indent=2) + "\n")
    browser = None
    try:
        if os.environ.get("ADMIN_BROWSER_SKIP_BUILD") != "1":
            node = os.environ.get("ADMIN_BROWSER_NODE") or shutil.which("node")
            assert node, "Node is unavailable"
            subprocess.run([node, str(Path(__file__).with_name("build.mjs"))], cwd=ROOT, check=True)
        build = json.loads((OUT / "build.json").read_text())
        report.update(sourceHead=build["sourceHead"], sourceDigest=build["sourceDigest"])
        for file, expected_digest in build["sourceFiles"].items():
            actual_digest = hashlib.sha256((ROOT / file).read_bytes()).hexdigest()
            assert actual_digest == expected_digest, f"Source changed since bundle was built: {file}"
        report["status"] = "launching"
        async with async_playwright() as playwright:
            chromium = os.environ.get("ADMIN_BROWSER_CHROMIUM") or shutil.which("chromium") or shutil.which("google-chrome")
            options = dict(headless=True, args=["--no-sandbox", "--disable-dev-shm-usage", "--disable-gpu"])
            if chromium:
                options["executable_path"] = chromium
            try:
                browser = await playwright.chromium.launch(**options)
            except Exception as failure:
                report["status"] = "browser-unavailable"
                report["errors"].append(str(failure))
                raise
            report["browser"] = browser.version
            report["status"] = "running"
            try:
                await scenarios(browser, report)
                report["status"] = "passed"
            finally:
                await browser.close()
    except Exception:
        if report["status"] != "browser-unavailable":
            report["status"] = "failed"
            report["errors"].append(traceback.format_exc())
        raise
    finally:
        report["completedAt"] = datetime.now(timezone.utc).isoformat()
        (OUT / "report.json").write_text(json.dumps(report, ensure_ascii=False, indent=2) + "\n")
        print(json.dumps({"status": report["status"], "checks": len(report["checks"]),
                          "screenshots": len(report["screenshots"]), "report": str(OUT / "report.json")}, ensure_ascii=False))


if __name__ == "__main__":
    asyncio.run(main())

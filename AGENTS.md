# Repository guidance

## Environment roles

- `17006` is the production environment. Production checkout: `/home/dq/work/standard-implementation-supervision`.
- `17007` is the dedicated test environment. Test checkout: `/home/dq/work/standard-implementation-supervision-test`.
- The environments share a host, so they must use distinct `SESSION_COOKIE_NAME` values. The production default is `security_supervision.sid`; the test environment uses `security_supervision_test.sid`.
- `17005` belongs to another service on the test host and must never be used.
- Deploy application changes to `17007` first unless the user explicitly requests production deployment.
- Deploying to `17007` does not authorize deploying to `17006`.

## Environment data synchronization

- Before any "双向同步" or data-only merge between `17006` and `17007`, read `docs/environment-data-synchronization.md`.
- "双向同步" means aligning business data while preserving each environment's own configuration and audit history. Never replace the production database or Docker volumes with test data.
- Merge missing identity data (`users`, `user_roles`) from whichever environment has it; preserve password hashes and role bindings. Do not overwrite existing users.
- Sync differing business rows through a temporary staging schema and a transactional upsert. Never truncate tables or delete production-only records.
- Keep environment-specific `system_settings`, `audit_logs`, `.env`, volumes, sessions and logs independent.
- Put one-off sync scripts outside Git repositories. Any `17006` database write still requires the production backup gate above.
- After a sync, verify full-table content hashes and `/health`; expected remaining differences are only explicitly independent tables such as `system_settings` and `audit_logs`.

## Development and testing

- Do not install dependencies or run dependency installation commands in the local Windows workspace. Local read-only inspection and tests using already available tools are fine.
- Install dependencies and build the application on the test host: `dq@172.20.30.201` over SSH port `1204`.
- GitHub `origin/main` is the deployment source of truth. Commit and push intended changes before deploying; never deploy uncommitted working-tree changes.
- Keep `reference-docs/` local and excluded from Git and Docker build contexts.

## Evidence source provenance

- Read `docs/evidence-source-collection-standard.md` before implementing or changing evidence collection, classification, deduplication, upload manifests, or source display.
- Read `docs/evidence-directory-organization-standard.md` before creating, moving, renaming, archiving, or deleting any evidence category, or before any evidence deduplication, version comparison, or bulk classification work. It is authoritative for directory structure, virtual branch configuration, naming, version/archive decisions, and empty-category cleanup.
- Key standing rules from that standard (details there):
  - A cloud-center branch **must** be a virtual category configured with all four of `is_virtual=true`, `reference_visibility='branch'`, `reference_cloud_center_id`, and `reference_cloud_center_ids`. Setting only `is_virtual` is a defect.
  - Never use inspection numbers or serial numbers (`10001增a`, `8001`, `001入职安全承诺书`) as entity directory names; keep numbers in file names, express inspection mapping through answer references.
  - Version recency is decided **only** by real file modification time, never by name suffixes such as 第二版/终版. Different role/position for the same person with the same code is a different file, not an old version.
  - Do not impose one naming template across material types. Keep each material's original filename structure and only normalize separators/suffixes. The `编号-入职安全承诺书-岗位-姓名` format is specific to onboarding commitments because their source filenames already carry that structure. Never invent codes, positions, or names that the source filename does not contain.
  - `原始来源证据树（临时参照）` copies are reference copies and must be excluded from deduplication and version comparison. **Dedup SQL must also filter out reference copies explicitly** (`x.copied_from_evidence_id IS NULL`): reference copies share the same `content_hash` as their source and sit at `pending_review`, so a hash-only check treats an original record as a duplicate of its own mirror. Never archive a record unless a live same-hash record with `copied_from_evidence_id IS NULL` still exists as keeper. After chapter sorting is complete and the user approves, the whole tree may be deleted after verifying every record is a reference copy (`copied_from_evidence_id` set, `candidate_eligible=false`), no answer/descriptor/package/subject/supervision references exist, blobs are shared with source records, and source paths are subsets of the source records; write per-record/per-category audits.
  - `章节独立证据` (`CUSTOM-MXMMMF3C`) holds materials that appear in only one source chapter. Structure is `章节独立证据 / <章节名> / <主题+编号目录> / <中心虚拟分支>`. Judge the center by `import_source_paths`, not by filename: one center in paths → that branch; two or more centers → public material directly in the numbered directory with `cloud_center_id = null`. `统一指挥中心` = `统一运维中心`; `自治区` = `新疆`.
  - Topic directory naming is `主题 + 编号`: take the **sub-number** when the source filename has `2016-019` (→ `019`), otherwise handle as 汇总. Four-digit business numbers such as `2016` / `2021` are inspection numbers, never strip them as years. Merge topics that differ only by center prefix (`抚州-`, `新疆-`, `统一运维中心-`, `曙光市`, e.g. `曙光市下云用户数据删除记录` merges into `下云用户数据删除记录`).
  - 汇总 rule: if a topic has numbered subdirectories, unnamed material goes to `主题名+汇总`; if a topic has no numbered subdirectories at all, files go directly in the topic directory and no 汇总 directory is created.
  - When a single numbered check item (e.g. chapter 8 `8043`) holds mixed materials with no single theme, keep the pure number as the directory name; business meaning is carried by the parent grouping (`访问控制` / `账号管理`).
  - Cross-chapter records: when `import_source_paths` spans several chapters, keep the main record in the primary chapter and add references to other chapters with 「手动添加到其他目录」 (`copied_from_evidence_id`, reuse blob). Do this only after all chapter directories exist; during sorting, record the cross-chapter list first instead of creating references immediately.
  - Batch/year copies: before archiving an older batch (`2025年` vs `2026年12月`, `配置管理202605` vs `202611`), count overlap in the database. If the old batch has substantial unique records it is not a pure copy and both batches are kept.
  - Records that appear only in `文档2基础信息证据材料` or `【旧版资料存档-废弃】` are archived; if they also have a non-deprecated source path they are not archived and follow the formal path.
  - Superseded or duplicate evidence is set to `status='archived'` with an `audit_logs` entry; evidence rows are never physically deleted. Empty categories may be deleted only after verifying zero evidence, children, answer links, rules, subjects, and supervision objects.
- This standard is also mandatory for evidence-package import, member normalization, and migration scripts. Reuse and move a confidently matched existing `STAGE-*` evidence record into its package-member directory; do not create a second `evidence_materials` row just to represent the same item in a directory. If the mapping is ambiguous, stop and report it for review.
- A virtual directory may contain files and ordinary child directories. “Not referenceable” means only that files under a virtual-directory path are excluded from standalone evidence candidates; it does not prohibit storing, browsing, downloading, or preserving those files as package members.
- When explicitly adding an existing file evidence item to another directory, create a separate business record with `copied_from_evidence_id`, reuse its existing blob through a new version row, and audit the operation. Do not upload or duplicate object bytes for this action; prevent duplicate copies in the same target directory.
- Original-source paths must come from the source tree, never from a staging/output path.
- Preserve both `first_seen_path` and every physical source occurrence. `first_seen_path` means the first deterministic scan result, not the filesystem creation time.
- Once registered, `first_seen_path` must not be silently replaced by a later scan. Corrections require an explicit audit action.
- Default collection is read-only and reference-based. Do not create a full staging copy of the source tree; upload directly from source paths when possible.
- Report directories and HTML report packages are atomic upload items. Their members must not be split into independent evidence records.

## Production database backup gate

This section is mandatory for every update of the `17006` production environment. Any production database inspection or action that pulls, rebuilds, migrates, restarts, or recreates production must wait until a verified production database backup exists for that update. Ordinary source-code inspection and local tests do not require a backup.

1. Before each production update, create a separate PostgreSQL custom-format backup on the test host.
2. Never rely on the existing PostgreSQL volume, a pretest backup, or a backup copied from `17007` as the production backup.
3. Store backups outside the Docker volume at `/home/dq/backups/standard-implementation-supervision-production`.
4. Ensure the backup directory is mode `700`, backup files are mode `600`, and filenames include a UTC timestamp and the current deployed revision.
5. Verify the dump is non-empty and readable with `pg_restore --list`.
6. If dump creation or either verification fails, stop immediately. Do not pull, rebuild, migrate, or recreate the production app.
7. Never delete old production backups during deployment. Retention cleanup requires explicit user approval.

Use this gate before every production update, adapting only the revision label:

```sh
set -eu
BACKUP_ROOT=/home/dq/backups/standard-implementation-supervision-production
mkdir -p "$BACKUP_ROOT"
chmod 700 "$BACKUP_ROOT"
STAMP=$(date -u +%Y%m%dT%H%M%SZ)
CURRENT_REV=$(git -C /home/dq/work/standard-implementation-supervision rev-parse --short HEAD)
TMP="/tmp/standard-implementation-supervision-production-$STAMP.dump"
FINAL="$BACKUP_ROOT/standard-implementation-supervision-production-$STAMP-before-$CURRENT_REV.dump"
test ! -e "$TMP"
test ! -e "$FINAL"
trap 'rm -f "$TMP" /tmp/standard-implementation-supervision-backup-list.txt' EXIT
docker exec standard-implementation-supervision-db-1 \
  pg_dump -U postgres -d security_supervision \
  --format=custom --no-owner --no-acl > "$TMP"
test -s "$TMP"
docker exec -i standard-implementation-supervision-db-1 \
  pg_restore --list < "$TMP" >/tmp/standard-implementation-supervision-backup-list.txt
test -s /tmp/standard-implementation-supervision-backup-list.txt
mv "$TMP" "$FINAL"
chmod 600 "$FINAL"
printf 'Verified production backup: %s\n' "$FINAL"
```

## Safe production deployment

- Preserve production `.env`, `standard-implementation-supervision_postgres-data`, `standard-implementation-supervision_app-storage`, and all other persistent data.
- Never run `docker compose down -v`, delete volumes, reset the database, or replace production with test volumes.
- Pull with `git pull --ff-only origin main`, rebuild the app image, and replace only the app service.
- Verify the container and `/health` endpoint after deployment, then verify the applied migration revision when migrations were included.
- Prefer replacing only the application service and avoid restarting unrelated Compose projects or services.

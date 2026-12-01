# Google Drive document storage

The API can store project uploads in Google Drive using personal Gmail OAuth or a service account with a Workspace Shared Drive. Set `DOCUMENT_STORAGE_PROVIDER=google-drive` to use Drive for new uploads; the default is `s3`. Existing S3 documents continue to use their original backend. This change does not copy old S3 files to Drive.

Project creation work orders, project Documents uploads, site photos/videos and attendance photos all use this storage selection. Generated reports and historical import source files are not automatically archived. Current formats remain PDF, PNG and JPEG for documents; site media also supports WebP, MP4, MOV and WebM. Documents/images are limited to 10 MiB and video to 50 MiB. Configure any hosting proxy/request size limits to allow those sizes plus multipart overhead.

## Personal Gmail: use OAuth

For a personal `@gmail.com` account, use **OAuth** and a normal folder in **My Drive**. You do not need a service account, private key, Shared Drive, or Content manager membership. The uploads use the Gmail account's storage quota. Complete this section instead of the service account steps below.

1. Create a folder named **PMT Assets** in your personal Google Drive. Open it and copy the folder ID from the URL after `/folders/`.
2. Open [Google Cloud Console](https://console.cloud.google.com/), create/select a project, and enable **Google Drive API** under **APIs & Services → Library**.
3. Configure the app under **Google Auth Platform** (or **OAuth consent screen**): set an app name and contact email, select **External** audience, and add your personal Gmail address as a test user while the app is in Testing.
4. Under **Clients** (or **Credentials → Create credentials → OAuth client ID**), create a **Web application** client. Add this exact **Authorized redirect URI**: `https://developers.google.com/oauthplayground`. Save its **Client ID** and **Client secret**.
5. Open [Google OAuth Playground](https://developers.google.com/oauthplayground/). In the settings gear, enable **Use your own OAuth credentials**, enter your Client ID and Client secret, and select **Offline** access.
6. In Step 1, enter scope `https://www.googleapis.com/auth/drive` and click **Authorize APIs**. Sign in with the Gmail account that owns PMT Assets and approve access for your app. This scope allows the server to manage Drive files accessible to that account, including the manually created root folder.
7. In Step 2, click **Exchange authorization code for tokens**. Copy the **Refresh token**, not the short-lived access token. Keep these credentials private; do not send them in chat.
8. Set the following on the **API and jobs worker** (root `.env` locally):

```dotenv
DOCUMENT_STORAGE_PROVIDER=google-drive
GOOGLE_DRIVE_AUTH_MODE=oauth
GOOGLE_DRIVE_ROOT_FOLDER_ID=YOUR_PMT_ASSETS_FOLDER_ID
GOOGLE_DRIVE_OAUTH_CLIENT_ID=YOUR_OAUTH_CLIENT_ID
GOOGLE_DRIVE_OAUTH_CLIENT_SECRET=YOUR_OAUTH_CLIENT_SECRET
GOOGLE_DRIVE_OAUTH_REFRESH_TOKEN=YOUR_REFRESH_TOKEN
```

Restart/redeploy the API and worker, then run `pnpm drive:check`. It should report a writable **My Drive** folder. The app automatically obtains access tokens using the refresh token; the user does not need to sign in for each upload.

For ongoing use, review the consent app's publishing status. Google's External apps in **Testing** issue refresh tokens that expire after seven days for Drive scopes. Move to **In production** and authorize again for ongoing use; follow Google's verification requirements if applicable to your app. Refresh tokens can still be revoked or expire, so reauthorize and update the refresh token if uploads report an authentication error. Always use your own OAuth client in Playground rather than its default credentials.

Official guidance: [OAuth offline access and refresh tokens](https://developers.google.com/identity/protocols/oauth2/web-server), [OAuth app states](https://developers.google.com/identity/protocols/oauth2/production-readiness/overview), [OAuth Playground](https://developers.google.com/oauthplayground/).

## Workspace service account: 1. Create the account

1. Open [Google Cloud Console](https://console.cloud.google.com/), create or select a project.
2. In **APIs & Services → Library**, enable **Google Drive API** for that project.
3. Open **IAM & Admin → Service Accounts → Create service account**. Use a name such as `pmt-document-storage`.
4. You do not need to grant a Google Cloud project role for Drive file access. Access is granted on the Shared Drive in the next step.
5. Open the service account → **Keys → Add key → Create new key → JSON**. Download and securely store the JSON file. Google only provides the private key when the key is created. If your organization's policy blocks key creation, ask the Cloud administrator; do not disable organization policies casually.

Official instructions: [Create service account credentials](https://developers.google.com/workspace/guides/create-credentials), [Create and delete service account keys](https://docs.cloud.google.com/iam/docs/keys-create-delete).

## 2. Give it access to a Shared Drive

**A personal Gmail/My Drive folder shared with the service account is insufficient for this implementation.** Service accounts have no storage quota and cannot own files. Use a supported Google Workspace edition with Shared Drives. This integration uses direct service account authentication, without domain-wide impersonation.

1. In Google Drive, create or select a **Shared Drive** for project files.
2. In **Manage members**, add the service account's `client_email` from the JSON file. Give it **Content manager** access. Your Workspace administrator may need to allow this service account as an external member.
3. Inside that Shared Drive, create a folder such as **PMT Assets**.
4. Open the folder. Copy the ID after `/folders/` in its URL. For `https://drive.google.com/drive/folders/ABC123`, use `ABC123`.
5. Keep Shared Drive membership restricted to the service account and trusted administrators. The app does not make files public or grant portal users Drive membership. Members with access to the Shared Drive can see its `_Quarantine` folders independently of the portal's scan restrictions.

Official requirements: [Shared Drives and service account storage](https://developers.google.com/workspace/drive/api/guides/about-shareddrives), [Manage Shared Drives](https://developers.google.com/workspace/drive/api/guides/manage-shareddrives).

## 3. Environment variables

Set these in the root `.env` for local development, and in the **API service and jobs worker's** environment settings for hosting:

```dotenv
DOCUMENT_STORAGE_PROVIDER=google-drive
GOOGLE_DRIVE_AUTH_MODE=service-account
GOOGLE_DRIVE_CLIENT_EMAIL=pmt-document-storage@your-project.iam.gserviceaccount.com
GOOGLE_DRIVE_PRIVATE_KEY="-----BEGIN PRIVATE KEY-----\nYOUR_PRIVATE_KEY_CONTENT\n-----END PRIVATE KEY-----\n"
GOOGLE_DRIVE_ROOT_FOLDER_ID=YOUR_SHARED_DRIVE_FOLDER_ID
```

| Variable                      | Value                                                                      |
| ----------------------------- | -------------------------------------------------------------------------- |
| `DOCUMENT_STORAGE_PROVIDER`   | Exactly `google-drive`                                                     |
| `GOOGLE_DRIVE_CLIENT_EMAIL`   | JSON field `client_email`                                                  |
| `GOOGLE_DRIVE_PRIVATE_KEY`    | JSON field `private_key`; PEM with real newlines or literal `\n` sequences |
| `GOOGLE_DRIVE_ROOT_FOLDER_ID` | ID of PMT Assets in the Shared Drive                                       |

For a hosting dashboard, paste the values without the surrounding `.env` quotes. Keep the full BEGIN/END PRIVATE KEY lines. No Google API key, OAuth client secret, JSON `private_key_id`, or JSON `project_id` environment variable is needed. The service account key differs from the browser's Maps API key.

Do not use a `NEXT_PUBLIC_` prefix, commit the downloaded JSON/private key, or put it into the web application's configuration. The web launcher strips the Drive credentials from its child environment. Set the same Drive credentials and root folder on the API and worker. S3 settings remain necessary only for old S3 documents or if you switch back to S3.

Restart/redeploy the API, web and worker after updating configuration. Local commands: `pnpm dev` and, in another terminal, `pnpm jobs:dev`.

## 4. Folder layout and file checks

Folders are created on demand:

```text
PMT Assets/
  Organization <organization-id>/
    <project-code> - <project-name> [<project-id>]/
      Work Orders/
      Documents/
      Site Media/
      Attendance Photos/
```

The project creation upload automatically goes into **Work Orders**. In a project's **Documents** section, select **Upload folder → Documents / Work Orders** before uploading. Site media and attendance photos are categorized automatically. Each category has an `_Quarantine` subfolder for original uploads; verified copies appear directly inside the category folder.

External malware scanning is optional. Without `MALWARE_SCAN_URL`, the API checks file size and signature and makes validated uploads available immediately, without a worker. With a scanner configured on the API and worker, files remain quarantined until the worker scans them successfully; see [Operations](OPERATIONS.md). Use **Retry verification** in Documents for existing pending files. The integration retains original quarantine files, as the existing S3 flow does; manage retention separately. Portal downloads check the user's session, organization and project access and fetch bytes through the API. No public Drive permissions are created.

## 5. Verify and troubleshoot

From the repository root, run `pnpm drive:check` to authenticate and confirm the root is a writable destination folder (My Drive for personal OAuth, Shared Drive for a service account). This command only reads folder metadata. It does not upload a file or prove scanner connectivity.

Create a project with a small PDF work order, then check the corresponding project's **Work Orders/\_Quarantine** folder in Drive. After scanning, confirm a verified copy appears in **Work Orders** and the portal allows downloading it. Also test an attendance photo and a site media file. Retry failures from the existing form rather than creating another project. Upload IDs are preallocated so a lost transfer response can be retried without duplicating the file.

- **Authentication failure:** for OAuth, verify the client ID/secret and refresh token, then reauthorize if needed. For a service account, verify `client_email`, full PEM `private_key`, active key and server clock. The API never needs your Google account password.
- **403:** enable Drive API and check the authorized account's folder access. For service accounts, also check Shared Drive membership/external sharing policies.
- **404/root folder validation:** confirm the folder ID and access. OAuth may use a writable My Drive folder; service accounts require a writable Shared Drive folder.
- **Storage quota error:** personal OAuth uses your Gmail account's available Drive quota. Service accounts must use a Workspace Shared Drive.
- **Upload succeeds, no download:** check worker/scanner configuration and scan result.
- **Large upload fails before reaching the API:** check hosting/proxy body limits. API limits still apply.

Live connectivity cannot be verified until credentials and a destination folder are configured. To rotate a service account key, replace `GOOGLE_DRIVE_PRIVATE_KEY` on API and worker, restart both, verify an upload, then revoke the old key. For personal OAuth, update the refresh token on both services after reauthorizing.

# Dataset modules

Dataset registrations pin every public file to a SHA-256 and version. The public dataset API
returns a manifest and serves only files explicitly listed in `publicFiles`; a request must pin
the version when downloading a file. Changing a file without updating its registered hash fails
closed. Publish a new immutable version instead of replacing files used by a running competition.
Register old and new versions side-by-side under the same dataset ID; event definitions pin a
version and new rooms persist that version so their dataset downloads do not silently move forward.

Private references are declared separately, with a pinned SHA-256 and private Blob pathname.
Production reads use Vercel private Blob storage; local development fixtures belong in the
Git-ignored `data/private/<dataset-id>/<version>/` directory, outside the public dataset root.
The private reference is never included in the public manifest, dataset download route, or Vercel
function bundle. The registry checks the reference hash before evaluation.

## Production setup

1. Create a **private** Vercel Blob store and connect it to the project. Vercel Functions use
   `BLOB_STORE_ID`/OIDC; local publishing uses a server-side `BLOB_READ_WRITE_TOKEN`.
2. Provide local reference files under `data/private/<dataset-id>/<version>/`, then run
   `npm run datasets:publish-private`. For backward compatibility, the current Clearway and
   synthetic registrations can also read their ignored local fixtures beside the public files.
   The command verifies declared hashes and size limits before uploading. Do not run it unless you
   intend to send those private files to the configured Blob store.
3. Set `COMPETITION_EVALUATION_SECRET` as a server-only environment variable. Never expose it to
   browser code. The evaluator returns `503` until it is configured.
4. To change a dataset, register a new version, update all file hashes and private Blob paths, and
   upload the new references. Do not overwrite an existing version's files.

Vercel's function file lists include dataset files from the public event roots and exclude the
Git-ignored `data/private/` tree, private truth files, and `quickread_answer_key.csv`.

Future events register their own dataset ID, version, public/private file descriptors, evaluation
columns, allowed labels, artifact contracts, and evaluator ID. Generic framework code must not
assume Clearway filenames or schema.

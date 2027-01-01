# mtavault: dl

A fast, lightweight microservice built with Bun and Hono for streaming files on demand with maximum efficiency.

## Run Locally

Clone the project

```bash
  git clone https://github.com/mtavault/dl
```

Go to the project directory

```bash
  cd dl
```

Install dependencies

```bash
  bun install
```

Start the server

```bash
  bun run dev
```

## Config

Copy `.env.example` to `.env` and fill in the values. In Docker, pass them to the container when it starts, for example with `env_file`. They are not part of the image.

`PORT` (4000 if it is missing)

`STORAGE_LOCATION` (contains the `public` and `private` folders)

`DL_SECRET` (the same as `DL_SECRET` of the API, signs the links for downloads and single files)

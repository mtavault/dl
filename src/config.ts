const storageLocation = process.env.STORAGE_LOCATION;
if (!storageLocation) throw new Error('STORAGE_LOCATION is not set, see .env.example');

export const config = {
  port: Number(process.env.PORT) || 4000,
  storageLocation,
  downloadSecret: process.env.DL_SECRET,
};

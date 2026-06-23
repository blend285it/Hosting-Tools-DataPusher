@echo off

echo ===== Build =====
call npm run build

echo ===== Generate Blob =====
node --experimental-sea-config sea-config.json

echo ===== Copy Node =====
copy "C:\Program Files\nodejs\node.exe" hosting-tools.exe

echo ===== Inject =====
npx postject hosting-tools.exe NODE_SEA_BLOB sea-prep.blob --sentinel-fuse NODE_SEA_FUSE_fce680ab2cc467b6e072b8b5df1996b2

echo ===== DONE =====
pause
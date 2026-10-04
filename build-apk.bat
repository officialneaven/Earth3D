@echo off
REM ============================================================================
REM  Earth3D - dong goi APK
REM  Buoc 1: dong bo web/ sang assets/www + sinh icon launcher
REM  Buoc 2: gradlew assembleDebug (hoac assembleRelease neu da co keystore)
REM
REM  Yeu cau: JDK 17 tro len, va bien ANDROID_HOME tro toi Android SDK.
REM ============================================================================
setlocal
cd /d "%~dp0\.."

echo [1/3] Dong bo tai nguyen web/ vao assets/www ...
call node tools\sync-android.mjs
if errorlevel 1 goto :fail

echo.
echo [2/3] Kiem tra moi truong build ...
where java >nul 2>nul
if errorlevel 1 (
  echo   [LOI] Khong tim thay Java. Cai JDK 17+ va them vao PATH.
  goto :fail
)
if "%ANDROID_HOME%"=="" (
  echo   [LOI] Chua dat ANDROID_HOME. Hay tro toi thu muc Android SDK.
  goto :fail
)
echo   Java: OK
echo   ANDROID_HOME: %ANDROID_HOME%

echo.
echo [3/3] Build APK ...
cd android
call gradlew.bat assembleDebug
if errorlevel 1 goto :fail

echo.
echo Xong! APK debug:
dir /b "app\build\outputs\apk\debug\*.apk"
echo.
echo De build ban phat hanh, tao keystore roi chay:
echo   keytool -genkey -v -keystore earth3d.jks -keyalg RSA -keysize 2048 -validity 10000 -alias earth3d
echo   them signingConfigs vao app\build.gradle, roi: gradlew.bat assembleRelease
endlocal
exit /b 0

:fail
echo.
echo BUILD THAT BAI.
exit /b 1
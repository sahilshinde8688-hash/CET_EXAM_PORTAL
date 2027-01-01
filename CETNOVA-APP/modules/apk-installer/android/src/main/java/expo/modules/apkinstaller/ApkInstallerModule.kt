package expo.modules.apkinstaller

import android.os.Build
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

class ApkInstallerModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("ApkInstaller")

    AsyncFunction("canRequestPackageInstalls") {
      val context = appContext.reactContext
        ?: throw IllegalStateException("Android package installation status is unavailable.")
      Build.VERSION.SDK_INT < Build.VERSION_CODES.O || context.packageManager.canRequestPackageInstalls()
    }

    AsyncFunction("getInstalledPackageInfo") {
      val context = appContext.reactContext
        ?: throw IllegalStateException("Android package information is unavailable.")
      val packageInfo = context.packageManager.getPackageInfo(context.packageName, 0)
      val versionCode = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
        packageInfo.longVersionCode
      } else {
        @Suppress("DEPRECATION")
        packageInfo.versionCode.toLong()
      }
      mapOf(
        "versionName" to (packageInfo.versionName ?: "unknown"),
        "versionCode" to versionCode,
      )
    }
  }
}

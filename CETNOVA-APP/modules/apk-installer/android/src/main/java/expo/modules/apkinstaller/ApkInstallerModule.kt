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
  }
}

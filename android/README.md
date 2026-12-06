# 安卓安装包

一个极薄的 WebView 壳，把网页版包成能安装的 apk。安装包里的页面仍然是线上那份，
所以**网页改了，安装包不用重发**；只有壳本身（图标、名字、权限、启动逻辑）改动时才需要重新打包。

## 结构

```
app/AndroidManifest.xml          清单：包名 cn.sppt.ledger、minSdk 23、targetSdk 34
app/src/cn/sppt/ledger/MainActivity.java   壳：WebView + 断网重试页 + 文件保存桥
app/res/                         图标与主题
build.sh                         打包脚本（aapt2 → javac → d8 → zipalign → apksigner）
pack.py                          把 classes.dex 塞进 apk
gen_icons.py                     从 icons/ 生成各密度启动图标
apk/                             已构建好的安装包
```

## 壳里做了三件事

1. 网页里「导出 Excel」用的是 `<a download>`，WebView 不支持。注入脚本把它接到原生，
   写入系统「下载」目录（Android 10+ 走 MediaStore，更早的写应用私有下载目录）。
2. 隐藏网页里的「装到手机桌面」提示条。
3. 把系统深浅色同步给状态栏/导航栏，避免顶部出现一条突兀的色带。

## 打包

需要 JDK 17 和 Android SDK（build-tools 34.0.0、platforms;android-34）：

```bash
export JDK_HOME=/path/to/jdk-17
export ANDROID_SDK_ROOT=/path/to/android-sdk
bash build.sh
```

签名文件放在 `keystore/sppt.jks`（不进仓库）。**必须每次用同一个签名**，否则手机上会提示
签名不一致，只能先卸载再装。升级时把 `AndroidManifest.xml` 的 `versionCode` 加一即可覆盖安装。

## 已验证

Android 14 模拟器：首屏加载、全年视图、记一笔面板、导出 CSV 到「下载」均正常。

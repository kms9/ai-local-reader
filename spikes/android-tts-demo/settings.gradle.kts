pluginManagement {
    repositories {
        google()
        mavenCentral()
        gradlePluginPortal()
    }
}
dependencyResolutionManagement {
    repositoriesMode.set(RepositoriesMode.FAIL_ON_PROJECT_REPOS)
    repositories {
        maven {
            url = uri(settingsDir.resolve("../../modules/local-media-tts/android/local-maven"))
        }
        google()
        mavenCentral()
    }
}
rootProject.name = "LocalAiReaderTtsDemo"
include(":app")

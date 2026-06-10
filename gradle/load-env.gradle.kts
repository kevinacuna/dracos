/**
 * Loads KEY=VALUE pairs from the project-root `.env` file into Gradle project properties.
 * Values from gradle.properties and -P flags take precedence.
 */
val dotEnvFile = settings.rootDir.resolve(".env")
if (dotEnvFile.isFile) {
    dotEnvFile.readLines().forEach { rawLine ->
        val line = rawLine.trim()
        if (line.isEmpty() || line.startsWith("#")) return@forEach

        val separatorIndex = line.indexOf('=')
        if (separatorIndex <= 0) return@forEach

        val key = line.substring(0, separatorIndex).trim()
        var value = line.substring(separatorIndex + 1).trim()
        if (
            (value.startsWith("\"") && value.endsWith("\"")) ||
            (value.startsWith("'") && value.endsWith("'"))
        ) {
            value = value.substring(1, value.length - 1)
        }

        settings.gradle.beforeProject { project ->
            if (project.findProperty(key) == null) {
                project.extensions.extraProperties.set(key, value)
            }
        }
    }
}

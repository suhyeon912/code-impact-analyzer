# 분석 서버 + 화면 + TS 분석기를 한 이미지로 묶는다 (14주차 배포).
#   docker compose up --build   →   http://localhost:8080
#
# 1) 화면(viewer) 빌드 → 2) 서버 jar 빌드 (화면을 static 으로 포함) → 3) 실행 이미지 (JRE + Node)

# ── 1. 화면 ─────────────────────────────────────────────────────────
FROM node:20-bookworm-slim AS viewer
WORKDIR /viewer
COPY viewer/package.json viewer/package-lock.json ./
RUN npm ci
COPY viewer/ ./
RUN npm run build

# ── 2. 서버 ─────────────────────────────────────────────────────────
FROM eclipse-temurin:21-jdk AS server
WORKDIR /src
COPY gradlew settings.gradle.kts build.gradle.kts ./
COPY gradle ./gradle
# Windows 에서 체크아웃하면 gradlew 가 CRLF 라 리눅스에서 실행되지 않는다
RUN sed -i 's/\r$//' gradlew && chmod +x gradlew && ./gradlew --no-daemon -q help
COPY src ./src
COPY --from=viewer /viewer/dist ./src/main/resources/static
RUN ./gradlew --no-daemon -q bootJar -x test && cp build/libs/*.jar /app.jar

# ── 3. 실행 ─────────────────────────────────────────────────────────
FROM node:20-bookworm-slim
ENV JAVA_HOME=/opt/java/openjdk
ENV PATH="${JAVA_HOME}/bin:${PATH}"
COPY --from=eclipse-temurin:21-jre /opt/java/openjdk /opt/java/openjdk
WORKDIR /app
COPY ts-analyzer/package.json ts-analyzer/package-lock.json ./ts-analyzer/
RUN cd ts-analyzer && npm ci --omit=dev
COPY ts-analyzer/index.js ./ts-analyzer/
COPY --from=server /app.jar ./app.jar

# Windows 에서 clone 한 저장소(작업 파일 CRLF, 커밋 LF)를 마운트하면 줄바꿈 차이만으로 모든 파일이 "수정됨" 으로 잡힌다.
# 호스트 git 의 core.autocrlf 와 같은 효과를 내도록 비교 시 CRLF 를 LF 로 맞춘다 (JGit 은 ~/.gitconfig 를 읽는다).
# 마운트한 Windows 파일은 실행 권한이 붙어 보이므로 권한 비교도 끈다.
RUN printf '[core]\n\tautocrlf = input\n\tfilemode = false\n' > /root/.gitconfig

# 분석할 프로젝트는 /workspace 아래에 마운트한다 (docker-compose.yml 의 IMPACT_WORKSPACE)
VOLUME /workspace
EXPOSE 8080
ENTRYPOINT ["java", "-Dfile.encoding=UTF-8", "-jar", "/app/app.jar", "--impact.ts-analyzer=/app/ts-analyzer/index.js"]

FROM node:24-bookworm-slim AS diagram
WORKDIR /src
COPY frontend/package.json frontend/
COPY frontend/src/field/mysql.json frontend/src/field/
COPY tools/build-diagram.mjs tools/diagram.jsx tools/
RUN --mount=type=cache,target=/root/.npm npm --prefix frontend run diagram

FROM node:24-bookworm-slim AS frontend
WORKDIR /src
COPY frontend/package*.json frontend/
RUN npm ci --prefix frontend --no-audit --no-fund
COPY frontend frontend
COPY docs docs
COPY tools tools
COPY agent agent
COPY README.md CHANGELOG.md LICENSE ./
COPY assets/readme assets/readme
RUN node --test agent/*.test.js tools/tests/*.test.mjs && npm --prefix frontend run build:app

FROM maven:3.9-eclipse-temurin-21 AS backend
WORKDIR /src
COPY backend/pom.xml backend/pom.xml
COPY tools/maven-cn-settings.xml /src/maven-settings.xml
COPY backend/src backend/src
# Java integration tests execute the same local Node bridge as the runtime.
COPY --from=frontend /usr/local/bin/node /usr/local/bin/node
COPY agent agent
RUN --mount=type=cache,target=/root/.m2 node --version && mvn -B -s /src/maven-settings.xml -f backend/pom.xml verify

FROM eclipse-temurin:21-jre-jammy
RUN apt-get update && apt-get install -y --no-install-recommends git && rm -rf /var/lib/apt/lists/* && git config --system --add safe.directory /app
RUN groupadd --gid 10001 semanote && useradd --uid 10001 --gid 10001 --create-home semanote
COPY --from=frontend /usr/local/bin/node /usr/local/bin/node
WORKDIR /app
COPY --from=backend /src/backend/target/semanote-web-*.jar /app/app.jar
COPY --from=frontend /src/frontend/dist /app/frontend/dist
COPY --from=diagram /src/frontend/dist/diagram /app/frontend/dist/diagram
COPY agent /app/agent
RUN mkdir -p /app/profile && chown semanote:semanote /app/profile
USER 10001:10001
ENV SEMANOTE_BIND_ADDRESS=0.0.0.0 SEMANOTE_SEED_CORPUS=false SEMANOTE_AUTH_ENABLED=true
EXPOSE 8090
ENTRYPOINT ["java","-XX:MaxRAMPercentage=65","-jar","/app/app.jar"]

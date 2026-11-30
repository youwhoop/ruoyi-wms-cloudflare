# 若依 WMS 后端 —— 生产镜像（适配 Northflank / Railway / Render 等 PaaS）
# 多阶段构建：Maven 编译 -> 精简 JRE 运行

# ---------- 构建阶段 ----------
FROM maven:3.9-eclipse-temurin-17 AS build
WORKDIR /build
COPY pom.xml ./
COPY ruoyi-admin-wms ruoyi-admin-wms/
COPY ruoyi-common ruoyi-common/
COPY ruoyi-modules ruoyi-modules/
# 用 prod profile 打包，跳过测试；平台构建时依赖会缓存
RUN mvn -B -q clean package -DskipTests -Pprod

# ---------- 运行阶段 ----------
FROM eclipse-temurin:17-jre-jammy
WORKDIR /app

# 若依 WMS 含 Lodop/网页打印，安装中文字体避免乱码
RUN apt-get update && apt-get install -y --no-install-recommends \
    fontconfig fonts-wqy-zenhei \
    && rm -rf /var/lib/apt/lists/*

COPY --from=build /build/ruoyi-admin-wms/target/ruoyi-admin-wms.jar /app/app.jar

ENV TZ=Asia/Shanghai
ENV SPRING_PROFILES_ACTIVE=prod
# 容器内存受限，限制 JVM 最大堆；Server 端口由平台 PORT 环境变量注入
ENV JAVA_OPTS="-XX:MaxRAMPercentage=70 -XX:+UseContainerSupport -Djava.security.egd=file:/dev/./urandom"

EXPOSE 8080

ENTRYPOINT ["sh", "-c", "exec java ${JAVA_OPTS} -jar /app/app.jar --server.port=${PORT:-8080}"]

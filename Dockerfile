# 1) Node 런타임
FROM node:20-bullseye-slim

# 2) 작업 디렉토리
WORKDIR /usr/src/app

# 3) 의존성 설치
COPY package*.json ./
RUN npm install --omit=dev

# 4) 나머지 코드 복사
COPY . .

# 5) 환경
ENV NODE_ENV=production

# 앱이 듣는 포트 (index.cjs에서 PORT=4000)
EXPOSE 4000

# 6) 서버 시작 커맨드
CMD ["node", "index.cjs"]

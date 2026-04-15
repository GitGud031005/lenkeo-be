# Dùng môi trường Node.js bản 20 siêu nhẹ
FROM node:20-alpine

# sharp requires libc6-compat on Alpine
RUN apk add --no-cache libc6-compat

# Cài đặt thư mục làm việc bên trong container
WORKDIR /usr/src/app

# Copy 2 file quản lý thư viện vào trước (để tận dụng cache)
COPY package*.json ./

# Cài đặt thư viện
RUN npm install

# Copy toàn bộ code vào
COPY . .

# Generate Prisma Client (RẤT QUAN TRỌNG: để Prisma tạo type cho Database)
RUN npx prisma generate

# Mở cổng 3001
EXPOSE 3001

# Lệnh chạy app ở chế độ Development (Tự động cập nhật khi bạn sửa code)
CMD ["npm", "run", "start:dev"]
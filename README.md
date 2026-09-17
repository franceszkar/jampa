# Discord Voice TTS Bot ภาษาไทย (ThonburianTTS)

ระบบ local TTS สองโปรเซส: FastAPI โหลด `biodatlab/ThonburianTTS` ค้างใน GPU และ Discord bot เรียก API แล้วเล่น WAV ใน voice channel คิวเสียงแยกต่อ guild และ inference ฝั่ง GPU ทำทีละงานเพื่อไม่ให้ชนกัน

> โมเดล ThonburianTTS ใช้สัญญาอนุญาต CC BY-NC-SA 4.0 (ไม่ใช่เพื่อการค้า) โปรดตรวจ license ก่อนนำไปใช้งานจริง

## สิ่งที่ต้องมี

- NVIDIA driver รุ่นใหม่ที่รองรับ RTX 5070 และ CUDA 12.8
- Native: Python 3.11, Node.js 20+ (แนะนำ 22), Git และ FFmpeg
- Docker: Docker Desktop/Engine, NVIDIA Container Toolkit และ `docker compose` รุ่นปัจจุบัน
- พื้นที่ว่างสำหรับโมเดล/แพ็กเกจหลาย GB และ RAM/VRAM เพียงพอ

RTX 50 series ควรใช้ PyTorch CUDA 12.8 ขึ้นไป หาก `torch.cuda.is_available()` เป็น false ให้แก้ driver/PyTorch ก่อน ระบบ fallback เป็น CPU ได้แต่ช้ามาก

## สร้าง Discord bot

1. ไปที่ Discord Developer Portal สร้าง Application แล้วเลือก **Bot > Add Bot**
2. เปิด **Message Content Intent**; บอทใช้ Guilds, Guild Messages, Guild Voice States และ Message Content
3. คัดลอก token และ Application ID ลง `.env` ห้าม commit token
4. ใน OAuth2 URL Generator เลือก scopes `bot` และ `applications.commands`
5. เลือกสิทธิ์ View Channels, Send Messages, Read Message History, Connect และ Speak แล้วใช้ URL เชิญบอทเข้า server
6. ใส่ `DISCORD_GUILD_ID` ระหว่างพัฒนาเพื่อให้ slash commands อัปเดตทันที หากเว้นว่างจะลงทะเบียน global ซึ่งอาจใช้เวลาปรากฏ

## ตั้งค่า

```powershell
Copy-Item .env.example .env
notepad .env
```

ค่าจำเป็นคือ `DISCORD_BOT_TOKEN` และ `DISCORD_CLIENT_ID` ค่า `TTS_CHANNEL_NAME=tts` ใช้ฟังข้อความตามชื่อ หรือกำหนด `TTS_CHANNEL_ID` เพื่อเจาะจงช่อง (มี priority เหนือชื่อ)

โมเดล F5 ต้องมีเสียงอ้างอิง วิธีง่ายที่สุดคือเริ่มระบบแล้วใช้ `/addvoice name:<ชื่อ> file:<ไฟล์> transcript:<คำพูดในไฟล์>` จากนั้น `/voice` เพื่อเลือกเสียง ควรใช้เสียงพูดชัด 3–15 วินาทีและใส่ transcript ให้ตรงเพื่อลดการใช้ ASR/VRAM

ถ้าต้องการให้ `voice=default` พร้อมทันที ให้กำหนด path ที่โปรเซสอ่านได้:

```dotenv
DEFAULT_REF_AUDIO=C:\audio\reference.wav
DEFAULT_REF_TEXT=ข้อความที่พูดอยู่ในไฟล์อ้างอิง
```

สำหรับ Docker ให้วางไฟล์ผ่าน `/addvoice` หลังระบบเริ่มแทน path บน host หรือแก้ compose เพื่อ mount ไฟล์เข้า container แล้วใช้ path ภายใน container

## วิธี A: รันตรงบน Windows (แนะนำสำหรับ GPU)

ติดตั้ง PyTorch CUDA 12.8 ก่อน แล้วติดตั้ง dependency อื่น (คำสั่งแรกสำคัญกับ RTX 5070):

```powershell
cd tts-server
py -3.11 -m venv .venv
.\.venv\Scripts\Activate.ps1
python -m pip install --upgrade pip
pip install torch==2.8.0 torchvision==0.23.0 torchaudio==2.8.0 --index-url https://download.pytorch.org/whl/cu128
pip install -r requirements.txt
python -c "import torch; print(torch.__version__, torch.cuda.is_available(), torch.cuda.get_device_name(0) if torch.cuda.is_available() else 'CPU')"
cd ..\discord-bot
npm install
cd ..
.\scripts\start-dev.ps1
```

`requirements.txt` มี torch pins ซ้ำโดยตั้งใจ; pip จะคง wheel cu128 ที่ติดตั้งไว้เมื่อเวอร์ชันตรงกัน การรันครั้งแรกดาวน์โหลด checkpoint/vocoder และอาจใช้เวลาหลายนาที

Linux/macOS ใช้ `python3.11 -m venv`, activate `.venv/bin/activate`, `npm install` และ `bash scripts/start-dev.sh` (macOS ไม่มี CUDA)

### แนะนำระหว่างทดสอบ: เปิดแยก 2 Terminal

Terminal 1 แสดง log ของโมเดล/API เท่านั้น:

```bash
cd /c/WebProject/DiscordTTS
bash scripts/start-tts.sh
```

รอ `/health` เป็น `ready` แล้วเปิด Terminal 2 สำหรับ log ของ Discord:

```bash
cd /c/WebProject/DiscordTTS
bash scripts/start-bot.sh
```

กด `Ctrl+C` ในแต่ละ Terminal เพื่อหยุดโปรเซสนั้นโดยตรง วิธีนี้เหมาะกับการหาว่าปัญหาอยู่ฝั่ง TTS หรือ Discord voice

## วิธี B: Docker Compose

ตั้งค่า `.env` แล้วตรวจ GPU ใน container ก่อน:

```powershell
docker run --rm --gpus all nvidia/cuda:12.8.1-base-ubuntu24.04 nvidia-smi
docker compose build
docker compose up
```

Compose mount `tts-server/voices` เพื่อเก็บเสียง และ named volume สำหรับ Hugging Face cache การเริ่มครั้งถัดไปจึงไม่ดาวน์โหลดใหม่ บอทจะรอจน health endpoint รายงานว่าโมเดล `ready` ก่อนเริ่ม

## ทดสอบ TTS server

ตรวจจน `ready` เป็น true:

```powershell
curl.exe http://localhost:8000/health
curl.exe http://localhost:8000/voices
```

ทดสอบแบบ standalone จากไฟล์โดยไม่ผ่าน Discord และไม่ต้องเปิด TTS server: สร้างไฟล์ UTF-8 เช่น `sample.txt` แล้วรัน:

```bash
bash scripts/tts-file.sh sample.txt
bash scripts/tts-file.sh sample.txt --voice default --output sample.wav
```

ผลลัพธ์จะอยู่ใน `output/` สคริปต์อ่าน `.env`, โหลดโมเดลเองหนึ่งครั้ง, แบ่งข้อความยาว และรวมกลับเป็น WAV เดียว ควรปิด TTS server ก่อนรัน เพราะ standalone process จะโหลดโมเดลอีกชุดลง GPU และอาจทำให้ VRAM ไม่พอ

เพิ่มเสียง (PowerShell ใช้ `curl.exe` ไม่ใช่ alias `curl`):

```powershell
curl.exe -X POST http://localhost:8000/voices -F "name=demo" -F "ref_text=สวัสดีครับ วันนี้อากาศดี" -F "file=@C:\audio\reference.wav"
curl.exe -X POST http://localhost:8000/tts -H "Content-Type: application/json" -d '{"text":"สวัสดีครับ ทดสอบระบบเสียงภาษาไทย","voice":"demo"}' --output test.wav
```

ใน Discord ใช้ `/set message channel:#ช่อง` เพื่อตั้งช่องรับข้อความต่อ server, `/join` เพื่อเข้าห้องเสียง, แล้วพิมพ์ในช่องที่เลือก คำสั่งอื่นมี `/voice`, `/addvoice`, `/tts-status`, `/leave` และ `/help` สำหรับดูรายการทั้งหมด การใช้ `/set` ต้องมีสิทธิ์ Manage Server และค่าจะถูกเก็บใน `discord-bot/data/guild-settings.json`

## API โดยย่อ

- `GET /health` — สถานะ model/device/error
- `GET /voices` — รายชื่อเสียง (ไม่เปิดเผย local path)
- `POST /voices` — multipart fields `name`, `file`, `ref_text` (optional)
- `POST /tts` — JSON `{ "text": "...", "voice": "demo" }` คืน `audio/wav`

ข้อความจำกัด 300 ตัวอักษร (ปรับด้วย env), แปลงเลขเป็นคำไทย, `555...` เป็นเสียงหัวเราะ และตัด URL/markdown/emoji ที่รบกวนการอ่าน

ความเร็วเสียงปรับด้วย `TTS_SPEED` ใน `.env`: `1.0` คือความเร็วเดิม แนะนำเริ่มที่ `0.95`; ค่ายิ่งต่ำยิ่งพูดช้าและอาจทำให้ประโยคยาวยืดผิดธรรมชาติ `TTS_TRAILING_SILENCE_MS` เติมช่วงเงียบท้ายเพื่อกัน Discord ตัดพยางค์สุดท้าย ทั้งสองค่าต้อง restart TTS server หลังแก้

ความลื่นของข้อความยาวปรับด้วย `TTS_CHUNK_LENGTH` และ `TTS_CHUNK_PAUSE_MS`; ค่าเริ่มต้น `100`/`120` ทำให้ช่วงพูดยาวขึ้นและพักระหว่างท่อนสั้นลง ส่วน `TTS_CROSS_FADE_DURATION=0.15`, `TTS_NFE_STEP=32` และ `TTS_CFG_STRENGTH=2.5` ควบคุมการเชื่อมเสียงและคุณภาพ inference ไม่แนะนำให้เพิ่ม NFE เกิน 40 เพราะช้าลงมากแต่คุณภาพเพิ่มไม่ชัดเจน

## ตรวจโค้ด

```powershell
cd discord-bot; npm run check
cd ..\tts-server; .\.venv\Scripts\python -m pytest
```

หากต้องการรัน pytest ให้ `pip install pytest` เพิ่ม (ไม่เป็น dependency ตอน runtime)

## แก้ปัญหา

- **CUDA false / no kernel image บน RTX 5070:** อัปเดต NVIDIA driver และติดตั้ง wheel `cu128` ตามคำสั่ง Native; อย่าใช้ torch CUDA รุ่นเก่า
- **CUDA out of memory:** ปิดโปรแกรมที่ใช้ GPU, ใส่ transcript ตอนเพิ่มเสียงเพื่อไม่โหลด ASR, restart TTS server; งาน inference ถูก lock ไว้ทีละงานแล้ว
- **โหลดโมเดลไม่ผ่าน:** ดู `error` จาก `/health`, เช็ก internet/พื้นที่ cache และ Hugging Face access; checkpoint ดาวน์โหลดเฉพาะครั้งแรก
- **FFmpeg not found:** ติดตั้ง FFmpeg แล้วให้ `ffmpeg -version` ทำงานได้ใน terminal ใหม่ Docker image ติดตั้งไว้แล้ว
- **บอทไม่อ่านข้อความ:** เปิด Message Content Intent, ตรวจชื่อ/ID ช่อง, ใช้ `/join`, และตรวจ View Channel/Send Messages
- **เข้าห้องแต่ไม่มีเสียง:** ให้สิทธิ์ Connect/Speak และตรวจ log ของ ffmpeg/voice connection
- **slash command ไม่ขึ้น:** ตรวจ Client ID; ตั้ง Guild ID ระหว่างพัฒนา แล้ว restart บอท
- **เสียงเพี้ยน:** ใช้ reference ที่เงียบสะอาดและ transcript ตรงทุกคำ ช่วง 3–15 วินาที

อ้างอิง implementation/model card: [ThonburianTTS repository](https://github.com/biodatlab/thonburian-tts), [Hugging Face model](https://huggingface.co/biodatlab/ThonburianTTS), และ [F5-TTS](https://github.com/SWivid/F5-TTS)

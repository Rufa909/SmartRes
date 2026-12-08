# Chatbot tư vấn món cho khách

## Cách dùng

Trên trang thực đơn, chạm **Trợ lý chọn món**. Khách có thể hỏi tên món, giá, hoặc nhờ gợi ý theo khẩu vị như món chay, đồ uống, ăn nhẹ và món cay. Có vài câu hỏi mẫu để bắt đầu.

Chatbot đưa thẻ món đang bán kèm giá và nút **Thêm vào giỏ**. Nút này chỉ thêm món vào giỏ; khách vẫn xem lại và tự xác nhận gọi món như trước. Nếu món ngừng bán trong lúc khách đang chat, món đó không được thêm.

## API và dữ liệu

- `POST /api/chatbot/message`
- `POST /api/staff/chatbot/message` dành cho nhân viên và quản lý đã đăng nhập; ứng dụng Flutter mở **Trợ lý chọn món** trong màn gọi món của bàn.
- `POST /api/staff/manager-chatbot/message` dành riêng cho tài khoản quản lý để hỏi doanh thu hoặc tra hóa đơn; chỉ role `manager` được truy cập.
- Body: `{ "message": "Gợi ý đồ uống", "cartItemIds": [1] }`
- API lấy thực đơn đang bật bán từ MySQL mỗi lần hỏi, không tin giá/tên do trình duyệt gửi lên.
- Tối đa 400 ký tự mỗi câu hỏi; phản hồi chỉ chứa món còn bán và bỏ qua món đã có trong giỏ.
- Nếu Gemini hoạt động, AI Service dùng Gemini để hiểu câu hỏi tiếng Việt tự nhiên và trả ID món gợi ý. Customer API kiểm tra ID đó với thực đơn hiện hành rồi tự lấy lại giá/tên; model không được tạo giá hay gửi đơn.
- API trả lời trực tiếp một số câu hỏi giá combo có tên món và số suất rõ ràng. Nếu tổng vượt giới hạn hoặc câu hỏi ngân sách có món thêm chưa xác minh được giá, API không trả thẻ món. Với câu hỏi dị ứng, API hướng khách hỏi nhân viên về thành phần và nguy cơ nhiễm chéo vì thực đơn chưa có dữ liệu dị ứng đã xác minh.
- Khi thiếu API key, AI Service tắt hoặc gọi Gemini lỗi, API dùng luật cục bộ. Luồng dự phòng không gợi ý món theo ngân sách khi chưa kiểm tra được điều kiện. Phản hồi API có `provider` là `gemini` hoặc `rule-based`.
- Với các câu cần Gemini, AI Service tạo embedding đa ngôn ngữ bằng `paraphrase-multilingual-MiniLM-L12-v2`, lưu/cập nhật vector món trong Qdrant rồi lấy tối đa 8 món gần nghĩa làm context (RAG). Menu hiện hành vẫn được lấy từ MySQL qua Customer API; nội dung món thay đổi thì embedding được cập nhật theo.
- Gemini vẫn là model sinh câu trả lời. Không cần tải Qwen hoặc cài `llama.cpp`. Prompt nhận diện đang hỗ trợ khách hay nhân viên; trợ lý nhân viên có hướng dẫn riêng cho thao tác gọi món và theo dõi bàn. Các câu giá, độ cay và một số điều kiện an toàn vẫn được xử lý bằng luật phía API trước khi gọi Gemini.
- Chatbot nhân viên mở trực tiếp từ icon nổi trên sơ đồ bàn. Có thể hỏi số bàn đang phục vụ, bàn trống/chờ thanh toán, thông tin bàn cụ thể và món đang gọi. Gợi ý món theo yêu cầu; sau đó nhân viên có thể nhắn `Đặt món vừa gợi ý cho bàn A01` để gửi đơn đúng bàn. API kiểm tra bàn còn đang phục vụ và món vẫn còn bán trước khi lưu.
- Trợ lý quản lý nằm ở biểu tượng chat trên Tổng quan, hỗ trợ doanh thu hôm nay, hôm qua, tuần/tháng này, khoảng ngày `YYYY-MM-DD`, hóa đơn theo mã/bàn, xem món trong hóa đơn gần nhất (ví dụ `hóa đơn bàn A01 gần nhất có gì`), 10 hóa đơn gần nhất và danh sách món đang hết. Kết quả dùng dữ liệu MySQL và giới hạn theo quyền quản lý.
- Khách có thể hỏi cách gọi món, thanh toán, theo dõi đơn và thời gian ra món. Thời gian phục vụ thay đổi theo món và hàng đợi nên chatbot hướng khách xem trạng thái trong **Đơn của tôi**, không tự hứa một thời điểm chính xác.
- Không gửi tên khách, mã bàn, token phiên hoặc nội dung đơn đến Gemini dưới dạng trường riêng. Prompt chứa nguyên văn câu hỏi, số người nếu có, ID món trong giỏ và thông tin món đang bán (ID, tên, mô tả, danh mục, giá cơ bản). Giá cơ bản chưa gồm chênh lệch khẩu phần hoặc món thêm.

## Bật Gemini free tier để demo

1. Tạo API key ở [Google AI Studio](https://aistudio.google.com/apikey).
2. Điền key vào `GEMINI_API_KEY` trong file `.env` ở thư mục gốc. Không dán key vào mã nguồn, frontend hoặc chat; `.env` đã được Git bỏ qua. Mặc định chatbot dùng model `gemini-3.5-flash-lite`.
3. Cài môi trường FastAPI lần đầu:

   ```powershell
   cd apps/ai-service
   python -m venv .venv
   .venv\Scripts\activate
   pip install -e .
   ```

4. Tại thư mục gốc, tải trước embedding model (lần đầu cần Internet; model được cache trên máy):

   ```powershell
   python -c "from sentence_transformers import SentenceTransformer; SentenceTransformer('sentence-transformers/paraphrase-multilingual-MiniLM-L12-v2')"
   ```

5. Mở terminal tại thư mục gốc repository và chạy `python -m uvicorn app.main:app --app-dir apps/ai-service --reload --port 8000`.
6. Terminal khác chạy `npm run dev:customer`, sau đó mở QR và hỏi chatbot.

Mặc định Qdrant chạy local embedded trong AI service, lưu dữ liệu tại `.qdrant/` và không cần Docker. Collection là `smartres_menu`. Nếu muốn chạy Qdrant thành server riêng, dùng `docker compose up -d qdrant` và đặt `QDRANT_URL=http://127.0.0.1:6333` cho AI service local; Docker Compose đã cấu hình AI container kết nối tới `http://qdrant:6333` và lưu dữ liệu trong volume `qdrant-data`.

Nếu không có key hoặc AI Service chưa chạy, chatbot vẫn dùng rule-based nhưng câu trả lời sẽ ít linh hoạt hơn. Google có thể dùng dữ liệu Gemini API ở free tier để cải thiện sản phẩm; trước khi dùng dữ liệu khách thật, kiểm tra điều khoản hiện hành và tránh gửi thông tin cá nhân.

## Chạy

Giao diện dùng Customer API và web; Gemini cần FastAPI riêng theo các bước trên. Chạy `npm run dev:customer`, mở một QR bàn, rồi chạm **Trợ lý chọn món**.

## Chuẩn bị fine-tuning

Tập train gồm 16 mẫu viết tay trong `apps/ai-service/training/chatbot-cases.json` và 84 mẫu sinh theo quy tắc từ 7 thực đơn giả lập trong `synthetic_cases.py`. Tập kiểm thử gồm 14 câu với tên và ID món riêng. Đây là tập thử nghiệm, với đáp án về giá được tính từ thực đơn mẫu.

Tại `apps/ai-service`, dùng môi trường Python đã cài theo hướng dẫn trên để xuất JSONL:

```powershell
python -m training.prepare --output-dir ../../output/chatbot-tuning
```

Script kiểm tra ID đề xuất, ID trong giỏ và câu hỏi trùng giữa hai tập. Đầu vào JSONL dùng cùng hàm tạo prompt với chatbot đang chạy. Chỉ dùng `train.jsonl` cho tuning. Giữ `test.jsonl` để so sánh Gemini gốc với model đã tune về độ đúng của món, phép tính giá, xử lý dữ liệu thiếu và thời gian trả lời.

### Đo model hiện tại

Tại `apps/ai-service`, dùng cùng môi trường Python và cấu hình Gemini như AI service:

```powershell
python -X utf8 -m training.evaluate
```

Script gọi Gemini trực tiếp với 14 câu và menu giả lập trong tập `test`, không cần chạy MySQL hay FastAPI. Kết quả có ID thực tế và mong đợi, các số tiền cần xuất hiện, câu trả lời để đọc đối chiếu và thời gian gọi model. Điểm số tiền chỉ kiểm tra số có xuất hiện. Cần đọc câu trả lời để chấm kết luận ngân sách và cách xử lý dữ liệu thiếu. Thời gian báo cáo không gồm MySQL, web hoặc fallback của Customer API.

Lượt đo đầu với `gemini-3.5-flash-lite` trả về 8/8, khớp tập ID 6/8, có số tiền mong đợi 3/3 và thời gian gọi model trung vị 1,38 giây. Hai câu lệch ID đều cần trả về danh sách rỗng. Một câu vẫn gợi ý món vượt ngân sách, câu kia vẫn đưa thẻ món dù chưa đủ thông tin để xác nhận phù hợp với người dị ứng sữa.

Kết quả đo trước khi chuyển sang RAG có một lượt đạt 14/14 phản hồi; đây là số liệu cũ của cấu hình Gemini không có Qdrant, không đại diện cho phiên bản hiện tại.

Lượt đo RAG + Gemini gần nhất nhận phản hồi cho 13/14 câu; một câu hết thời gian sau ba lần thử lại do Gemini trả HTTP 504. Trong 13 câu có phản hồi, ID khớp 12/13 và các số tiền cần kiểm tra khớp 5/5. Sai lệch ID ở câu ngân sách có món thêm chưa biết giá được chặn ở Customer API và Staff API trước khi gọi AI.

`npm --workspace apps/api run test:chatbot` chạy hồi quy HTTP với AI giả lập, gồm khách, nhân viên, quyền truy cập, giá, dị ứng, follow-up và fallback. Không cần MySQL hoặc Gemini API key cho lệnh này.

### Chạy job trên Google Cloud

Dùng một Google Cloud project đã bật thanh toán và Vertex AI API, tài khoản có quyền tạo tuning job và bucket Cloud Storage mà dịch vụ có quyền đọc. Đăng nhập ADC trên máy chạy job. Đổi `PROJECT_ID` và `BUCKET` theo project thực tế. [Hướng dẫn Google Cloud](https://docs.cloud.google.com/gemini-enterprise-agent-platform/models/tuning/supervised-tuning/use)

```powershell
gcloud auth login
gcloud auth application-default login
gcloud auth application-default set-quota-project PROJECT_ID
gcloud storage cp ../../output/chatbot-tuning/train.jsonl gs://BUCKET/smartres/train.jsonl
python -m training.tune create --project PROJECT_ID --location us --train-uri gs://BUCKET/smartres/train.jsonl
```

Lệnh cuối cho xem cấu hình. Thêm `--submit` để thực sự tạo job `gemini-3.5-flash-lite`. Lưu tên job và dùng `python -m training.tune status TÊN_JOB` để lấy endpoint khi hoàn tất. Không tải `test.jsonl` vào job.

Để thử model đã tune, đặt `GEMINI_TUNED_ENDPOINT=projects/.../locations/us/endpoints/...` trong môi trường terminal đã đăng nhập ADC rồi chạy lại `python -X utf8 -m training.evaluate`. Sau khi so kết quả, nếu muốn dùng endpoint cho app, thêm biến đó vào `.env` và khởi động lại AI service bằng tài khoản có quyền gọi endpoint. Khi để trống `GEMINI_TUNED_ENDPOINT`, AI service chọn model Gemini qua API key như trước.

### Fine-tune LLM local cho đồ án

`training.local_lora` huấn luyện adapter LoRA của [Qwen2.5‑0.5B‑Instruct](https://huggingface.co/Qwen/Qwen2.5-0.5B-Instruct) từ `train.jsonl`. Model gốc được cố định trọng số, loss tính trên token của câu trả lời JSON. Script đo base và adapter trên cùng `test.jsonl`, rồi lưu các kết quả từng câu trong `metrics.json`.

Ví dụ trên Windows với GPU NVIDIA hỗ trợ CUDA 12.6. Tạo môi trường riêng từ thư mục gốc sau khi đã xuất dữ liệu:

```powershell
python -m venv output/chatbot-tuning/.venv-lora
$smartresLoraPython = (Resolve-Path output/chatbot-tuning/.venv-lora/Scripts/python.exe).Path
& $smartresLoraPython -m pip install --no-cache-dir torch==2.9.1 --index-url https://download.pytorch.org/whl/cu126
& $smartresLoraPython -m pip install --no-cache-dir 'transformers>=4.51,<5' 'peft>=0.15,<0.19'
Set-Location apps/ai-service
& $smartresLoraPython -X utf8 -m training.local_lora --train ../../output/chatbot-tuning/train.jsonl --test ../../output/chatbot-tuning/test.jsonl --cache-dir ../../output/chatbot-tuning/hf-cache --output-dir ../../output/chatbot-tuning/qwen-lora-run
```

Nếu đã có checkpoint Qwen đúng revision, dùng `--base-dir` để train offline. Thư mục `adapter` chứa trọng số LoRA và tokenizer, dùng cùng model Qwen gốc. Với máy không có CUDA có thể cài bản PyTorch CPU và dùng `--device cpu`, thời gian train sẽ lâu hơn. Thí nghiệm này độc lập với cấu hình Gemini đang chạy trong SmartRes.

Lượt thử trên RTX 2050 dùng 100 mẫu giả lập, 2 epoch và 540.672 tham số LoRA có thể học. Training loss trung bình giảm từ 1,4350 xuống 0,7504. Trên 14 câu giữ riêng, JSON đúng cấu trúc tăng từ 3/14 lên 14/14 và tập ID món đúng tăng từ 1/14 lên 3/14. Kết quả cho thấy adapter học được định dạng đầu ra, còn độ chính xác chọn món thấp. Chỉ số ID cũng không thay thế việc đọc nội dung phản hồi. Trọng số và kết quả lượt này ở `output/chatbot-tuning/qwen-lora-run/` trên máy chạy train.

#### Thử nghiệm LoRA chuyên chọn món

Thêm `--task select --epochs 3` vào lệnh local và chọn `--output-dir` mới, ví dụ `../../output/chatbot-tuning/qwen-lora-selection`. Script xáo thứ tự menu để tạo hai lượt biểu diễn cho mỗi mẫu train. Model xuất mảng mã tạm như `["A","C"]`, script đổi các mã đó trở lại ID món của menu tương ứng để chấm. Cùng tập 14 câu hồi quy giữ ngoài dữ liệu train được dùng để so kết quả chọn món. JSON của thí nghiệm này chỉ là mảng mã lựa chọn; thí nghiệm không chấm văn bản tư vấn.

Lượt chuyên chọn món dùng 100 mẫu nguồn, 200 lượt biểu diễn và 3 epoch trên RTX 2050. Qwen gốc khớp tập ID 2/14 với prompt chọn món, adapter khớp 10/14. Lượt trước sinh cả lời tư vấn và ID, khớp 3/14 trên cùng câu kiểm tra. Adapter mới vẫn sai 3 câu ngân sách và 1 câu đổi đồ uống. SmartRes tiếp tục dùng Gemini và quy tắc phía API trong luồng đang chạy. Kết quả chi tiết nằm trong `output/chatbot-tuning/qwen-lora-selection/metrics.json`.

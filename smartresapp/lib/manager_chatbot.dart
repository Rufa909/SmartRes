import 'package:flutter/material.dart';

import 'restaurant_theme.dart';
import 'staff_api.dart';

class ManagerChatbot extends StatefulWidget {
  final StaffApi api;
  const ManagerChatbot({super.key, required this.api});

  @override
  State<ManagerChatbot> createState() => _ManagerChatbotState();
}

class _ManagerChatbotState extends State<ManagerChatbot> {
  final input = TextEditingController();
  final scroll = ScrollController();
  bool busy = false;
  final messages = <Map<String, String>>[
    {
      'role': 'assistant',
      'text': 'Mình giúp tra doanh thu theo thời gian và tìm hóa đơn đã thanh toán. Bạn có thể hỏi “doanh thu hôm nay” hoặc “hóa đơn bàn A01”.',
    },
  ];

  @override
  void dispose() {
    input.dispose();
    scroll.dispose();
    super.dispose();
  }

  void scrollEnd() => WidgetsBinding.instance.addPostFrameCallback((_) {
    if (scroll.hasClients) {
      scroll.animateTo(
        scroll.position.maxScrollExtent,
        duration: const Duration(milliseconds: 220),
        curve: Curves.easeOut,
      );
    }
  });

  Future<void> send([String? prompt]) async {
    final question = (prompt ?? input.text).trim();
    if (question.isEmpty || busy) return;
    setState(() {
      busy = true;
      input.clear();
      messages.add({'role': 'user', 'text': question});
    });
    scrollEnd();
    try {
      final data = await widget.api.managerChatbot(question);
      if (!mounted) return;
      setState(() => messages.add({
        'role': 'assistant',
        'text': data['reply'] as String? ?? 'Mình chưa tìm được dữ liệu phù hợp.',
      }));
    } catch (error) {
      if (mounted) setState(() => messages.add({'role': 'assistant', 'text': error.toString()}));
    } finally {
      if (mounted) setState(() => busy = false);
      scrollEnd();
    }
  }

  @override
  Widget build(BuildContext context) => FractionallySizedBox(
    heightFactor: .86,
    child: SafeArea(
      child: Material(
        color: const Color(0xFFF7F7FA),
        borderRadius: const BorderRadius.vertical(top: Radius.circular(24)),
        clipBehavior: Clip.antiAlias,
        child: Column(children: [
          Container(
            color: ink,
            padding: const EdgeInsets.fromLTRB(18, 14, 10, 14),
            child: Row(children: [
              const CircleAvatar(backgroundColor: Colors.white, child: Icon(Icons.insights, color: brandOrange)),
              const SizedBox(width: 12),
              const Expanded(child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                Text('Trợ lý quản lý', style: TextStyle(color: Colors.white, fontSize: 17, fontWeight: FontWeight.w800)),
                Text('Tra cứu doanh thu và hóa đơn', style: TextStyle(color: Color(0xFFB9C0C8), fontSize: 12)),
              ])),
              IconButton(tooltip: 'Đóng trợ lý', onPressed: () => Navigator.pop(context), icon: const Icon(Icons.close, color: Colors.white)),
            ]),
          ),
          SingleChildScrollView(
            scrollDirection: Axis.horizontal,
            padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 8),
            child: Row(children: [
              for (final prompt in ['Doanh thu hôm nay', 'Doanh thu hôm qua', 'Doanh thu tháng này', 'Hóa đơn gần nhất'])
                Padding(padding: const EdgeInsets.only(right: 6), child: ActionChip(label: Text(prompt), onPressed: busy ? null : () => send(prompt))),
            ]),
          ),
          Expanded(child: ListView.builder(
            controller: scroll,
            padding: const EdgeInsets.all(14),
            itemCount: messages.length + (busy ? 1 : 0),
            itemBuilder: (_, index) {
              if (index == messages.length) return const Align(alignment: Alignment.centerLeft, child: Padding(padding: EdgeInsets.all(12), child: CircularProgressIndicator()));
              final message = messages[index];
              final user = message['role'] == 'user';
              return Align(
                alignment: user ? Alignment.centerRight : Alignment.centerLeft,
                child: Container(
                  constraints: const BoxConstraints(maxWidth: 360),
                  margin: const EdgeInsets.only(bottom: 10),
                  padding: const EdgeInsets.all(12),
                  decoration: BoxDecoration(color: user ? brandOrange : Colors.white, borderRadius: BorderRadius.circular(16)),
                  child: SelectableText(message['text']!, style: TextStyle(color: user ? Colors.white : ink, height: 1.4)),
                ),
              );
            },
          )),
          Padding(
            padding: EdgeInsets.fromLTRB(12, 8, 12, 12 + MediaQuery.viewInsetsOf(context).bottom),
            child: Row(children: [
              Expanded(child: TextField(
                controller: input,
                minLines: 1,
                maxLines: 3,
                textInputAction: TextInputAction.send,
                onSubmitted: (_) => send(),
                decoration: const InputDecoration(hintText: 'Hỏi doanh thu hoặc mã/bàn hóa đơn'),
              )),
              const SizedBox(width: 8),
              IconButton.filled(onPressed: busy ? null : () => send(), icon: const Icon(Icons.send)),
            ]),
          ),
        ]),
      ),
    ),
  );
}

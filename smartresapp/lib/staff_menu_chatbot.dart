import 'dart:async';

import 'package:flutter/material.dart';

import 'restaurant_theme.dart';
import 'staff_api.dart';

class StaffMenuChatbot extends StatefulWidget {
  final StaffApi api;
  final Map<String, dynamic>? table;
  final List<Map<String, dynamic>> tables;
  final List<Map<String, dynamic>> menu;
  final Map<int, int> cart;
  final ValueChanged<int>? onAdd;

  const StaffMenuChatbot({
    super.key,
    required this.api,
    this.table,
    this.tables = const [],
    this.menu = const [],
    this.cart = const {},
    this.onAdd,
  });

  @override
  State<StaffMenuChatbot> createState() => _StaffMenuChatbotState();
}

class _StaffMenuChatbotState extends State<StaffMenuChatbot> {
  final input = TextEditingController();
  final scroll = ScrollController();
  bool busy = false;
  Map<String, dynamic>? chatContext;
  final Map<int, Map<String, dynamic>> recentSuggestions = {};
  final List<Map<String, dynamic>> messages = [
    {
      'role': 'assistant',
      'text': 'Mình có thể xem tình hình bàn của quán, tư vấn món và gửi món đến bàn bạn yêu cầu. Bạn muốn hỏi gì?',
    },
  ];

  @override
  void dispose() {
    input.dispose();
    scroll.dispose();
    super.dispose();
  }

  String money(num value) =>
      '${value.toInt().toString().replaceAllMapped(RegExp(r'(\d)(?=(\d{3})+$)'), (match) => '${match[1]}.')}đ';

  String? tableCodeIn(String message) {
    for (final table in widget.tables) {
      final code = table['code']?.toString();
      if (code != null &&
          RegExp(
            '\\b${RegExp.escape(code)}\\b',
            caseSensitive: false,
          ).hasMatch(message)) {
        return code;
      }
    }
    final match = RegExp(
      r'\b(?:bàn|ban)\s*([A-Za-z]\d{2,3})\b',
      caseSensitive: false,
    ).firstMatch(message);
    return match?.group(1)?.toUpperCase();
  }

  Future<void> placeOrderFor(
    String message, {
    Map<String, dynamic>? onlySuggestion,
  }) async {
    final code = tableCodeIn(message) ?? widget.table?['code']?.toString();
    if (code == null) {
      addAssistant(
        'Bạn muốn đặt cho bàn nào? Ví dụ: “Đặt món vừa gợi ý cho bàn A01”.',
      );
      return;
    }
    final table = widget.tables.cast<Map<String, dynamic>?>().firstWhere(
      (row) => row?['code'].toString().toLowerCase() == code.toLowerCase(),
      orElse: () =>
          widget.table?['code'].toString().toLowerCase() == code.toLowerCase()
          ? widget.table
          : null,
    );
    if (table == null) {
      addAssistant(
        'Mình chưa tìm thấy bàn $code. Bạn kiểm tra lại mã bàn nhé.',
      );
      return;
    }
    if (table['status'] != 'dining') {
      addAssistant(
        'Bàn $code chưa ở trạng thái đang phục vụ. Nhận bàn trước rồi mình mới gửi món được nhé.',
      );
      return;
    }
    final lowered = message.toLowerCase();
    var selected = onlySuggestion == null
        ? recentSuggestions.values.toList()
        : [onlySuggestion];
    final named = selected
        .where(
          (item) => lowered.contains((item['name'] as String).toLowerCase()),
        )
        .toList();
    if (named.isNotEmpty) selected = named;
    if (selected.isEmpty) {
      addAssistant(
        'Bạn hãy hỏi mình gợi ý món trước, rồi nói món nào và bàn cần đặt nhé.',
      );
      return;
    }
    final available = selected
        .where(
          (suggestion) => widget.menu.any(
            (item) =>
                item['id'] == suggestion['id'] && item['available'] == true,
          ),
        )
        .toList();
    if (available.isEmpty) {
      addAssistant(
        'Các món vừa gợi ý đã hết bán. Mình tải lại thực đơn rồi bạn hỏi gợi ý lại nhé.',
      );
      return;
    }
    final cart = {for (final item in available) (item['id'] as num).toInt(): 1};
    try {
      final result = await widget.api.order(
        (table['id'] as num).toInt(),
        cart,
        newRequestId(),
      );
      if (!mounted) return;
      addAssistant(
        'Đã gửi đơn ${result['orderCode']} cho bàn $code gồm ${available.map((item) => item['name']).join(', ')} · ${money(result['totalAmount'] as num)}.',
      );
    } catch (error) {
      addAssistant('Chưa gửi được món cho bàn $code: $error');
    }
  }

  void addAssistant(String text) {
    if (!mounted) return;
    setState(() => messages.add({'role': 'assistant', 'text': text}));
    scrollToEnd();
  }

  void scrollToEnd() {
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (scroll.hasClients) {
        scroll.animateTo(
          scroll.position.maxScrollExtent,
          duration: const Duration(milliseconds: 250),
          curve: Curves.easeOut,
        );
      }
    });
  }

  Future<void> send([String? quickMessage]) async {
    final message = (quickMessage ?? input.text).trim();
    if (message.isEmpty || busy) return;
    setState(() {
      busy = true;
      input.clear();
      messages.add({'role': 'user', 'text': message});
    });
    scrollToEnd();
    final normalized = message.toLowerCase();
    final orderIntent = [
      'đặt',
      'dat ',
      'gửi đơn',
      'gui don',
      'lên đơn',
      'len don',
      'order',
      'gọi món',
      'goi mon',
    ].any(normalized.contains);
    if (orderIntent && (tableCodeIn(message) != null || widget.table != null)) {
      await placeOrderFor(message);
      if (mounted) setState(() => busy = false);
      return;
    }
    try {
      final guests = widget.table?['guests'];
      final data = await widget.api.chatbot(
        message,
        widget.cart.keys.toList(),
        partySize: guests is int && guests > 0 ? guests : null,
        tableId: widget.table == null
            ? null
            : (widget.table!['id'] as num).toInt(),
        tableCode: tableCodeIn(message),
        context: chatContext,
      );
      if (!mounted) return;
      setState(() {
        chatContext = data['context'] as Map<String, dynamic>?;
        final suggestions = ((data['suggestions'] as List?) ?? const [])
            .cast<Map<String, dynamic>>();
        for (final suggestion in suggestions) {
          recentSuggestions[(suggestion['id'] as num).toInt()] = suggestion;
        }
        messages.add({
          'role': 'assistant',
          'text': data['reply'] as String? ?? 'Bạn nói rõ thêm một chút nhé.',
          'provider': data['provider'],
          'suggestions': suggestions,
        });
      });
    } catch (error) {
      if (!mounted) return;
      setState(() {
        messages.add({'role': 'assistant', 'text': error.toString()});
      });
    } finally {
      if (mounted) setState(() => busy = false);
      scrollToEnd();
    }
  }

  void addSuggestion(Map<String, dynamic> suggestion) {
    final id = (suggestion['id'] as num).toInt();
    if (widget.table == null) {
      unawaited(placeSuggestionWithTable(suggestion));
      return;
    }
    final item = widget.menu.cast<Map<String, dynamic>?>().firstWhere(
      (candidate) => candidate?['id'] == id && candidate?['available'] == true,
      orElse: () => null,
    );
    final name = suggestion['name'] as String? ?? 'Món';
    setState(() {
      if (item == null) {
        messages.add({
          'role': 'assistant',
          'text': '$name vừa ngừng bán nên chưa thể thêm vào giỏ.',
        });
      } else {
        widget.onAdd?.call(id);
        messages.add({
          'role': 'assistant',
          'text':
              'Đã thêm $name vào giỏ của bàn ${widget.table?['code'] ?? 'đang chọn'}.',
        });
      }
    });
    scrollToEnd();
  }

  Future<void> placeSuggestionWithTable(Map<String, dynamic> suggestion) async {
    final active = widget.tables
        .where((table) => table['status'] == 'dining')
        .toList();
    if (active.isEmpty) {
      addAssistant('Chưa có bàn đang phục vụ để đặt món.');
      return;
    }
    final selected = await showModalBottomSheet<Map<String, dynamic>>(
      context: context,
      builder: (context) => SafeArea(
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            const ListTile(title: Text('Đặt món này cho bàn nào?')),
            for (final table in active)
              ListTile(
                title: Text('Bàn ${table['code']}'),
                subtitle: Text('${table['guests']} khách · ${table['area']}'),
                onTap: () => Navigator.pop(context, table),
              ),
          ],
        ),
      ),
    );
    if (selected == null || !mounted) return;
    setState(() => busy = true);
    try {
      await placeOrderFor(
        'đặt cho bàn ${selected['code']}',
        onlySuggestion: suggestion,
      );
    } finally {
      if (mounted) setState(() => busy = false);
    }
  }

  @override
  Widget build(BuildContext context) => FractionallySizedBox(
    heightFactor: .9,
    child: SafeArea(
      child: Material(
        color: const Color(0xFFF7F7FA),
        borderRadius: const BorderRadius.vertical(top: Radius.circular(28)),
        clipBehavior: Clip.antiAlias,
        child: Column(
          children: [
            Container(
              color: ink,
              padding: const EdgeInsets.fromLTRB(18, 14, 10, 14),
              child: Row(
                children: [
                  const CircleAvatar(
                    backgroundColor: Colors.white,
                    child: Icon(Icons.auto_awesome, color: brandOrange),
                  ),
                  const SizedBox(width: 12),
                  Expanded(
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Text(
                          widget.table == null
                              ? 'Trợ lý nhân viên'
                              : 'Trợ lý chọn món',
                          style: TextStyle(
                            color: Colors.white,
                            fontWeight: FontWeight.w800,
                            fontSize: 17,
                          ),
                        ),
                        Text(
                          widget.table == null
                              ? 'Hỏi tình hình quán · tư vấn và đặt món'
                              : 'Bàn ${widget.table!['code']} · tư vấn từ menu đang bán',
                          style: const TextStyle(
                            color: Color(0xFFB9C0C8),
                            fontSize: 12,
                          ),
                        ),
                      ],
                    ),
                  ),
                  IconButton(
                    tooltip: 'Đóng trợ lý',
                    onPressed: () => Navigator.pop(context),
                    icon: const Icon(Icons.close, color: Colors.white),
                  ),
                ],
              ),
            ),
            Expanded(
              child: ListView.builder(
                controller: scroll,
                padding: const EdgeInsets.all(16),
                itemCount: messages.length + (busy ? 1 : 0),
                itemBuilder: (_, index) {
                  if (index == messages.length) {
                    return const Align(
                      alignment: Alignment.centerLeft,
                      child: Card(
                        child: Padding(
                          padding: EdgeInsets.all(12),
                          child: Row(
                            mainAxisSize: MainAxisSize.min,
                            children: [
                              SizedBox(
                                width: 16,
                                height: 16,
                                child: CircularProgressIndicator(
                                  strokeWidth: 2,
                                ),
                              ),
                              SizedBox(width: 8),
                              Text('Đang xem thực đơn…'),
                            ],
                          ),
                        ),
                      ),
                    );
                  }
                  final message = messages[index];
                  final user = message['role'] == 'user';
                  final suggestions =
                      (message['suggestions'] as List<Map<String, dynamic>>?) ??
                      const [];
                  return Align(
                    alignment: user
                        ? Alignment.centerRight
                        : Alignment.centerLeft,
                    child: Container(
                      constraints: const BoxConstraints(maxWidth: 340),
                      margin: const EdgeInsets.only(bottom: 12),
                      padding: const EdgeInsets.all(12),
                      decoration: BoxDecoration(
                        color: user ? brandOrange : Colors.white,
                        borderRadius: BorderRadius.circular(18),
                        border: user
                            ? null
                            : Border.all(color: const Color(0xFFE5E7EB)),
                      ),
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Text(
                            message['text'] as String,
                            style: TextStyle(
                              color: user ? Colors.white : ink,
                              height: 1.35,
                            ),
                          ),
                          if (!user && message['provider'] != null)
                            Padding(
                              padding: const EdgeInsets.only(top: 4),
                              child: Text(
                                message['provider'] == 'gemini'
                                    ? 'Gemini'
                                    : 'Theo quy tắc',
                                style: const TextStyle(
                                  color: Colors.grey,
                                  fontSize: 10,
                                ),
                              ),
                            ),
                          ...suggestions.map(
                            (suggestion) => Container(
                              margin: const EdgeInsets.only(top: 10),
                              padding: const EdgeInsets.all(10),
                              decoration: BoxDecoration(
                                color: const Color(0xFFFFF7F3),
                                borderRadius: BorderRadius.circular(12),
                              ),
                              child: Column(
                                crossAxisAlignment: CrossAxisAlignment.stretch,
                                children: [
                                  Row(
                                    children: [
                                      Expanded(
                                        child: Text(
                                          suggestion['name'] as String,
                                          style: const TextStyle(
                                            fontWeight: FontWeight.w800,
                                          ),
                                        ),
                                      ),
                                      Text(
                                        money(suggestion['price'] as num),
                                        style: const TextStyle(
                                          color: brandOrange,
                                          fontWeight: FontWeight.w800,
                                        ),
                                      ),
                                    ],
                                  ),
                                  if ((suggestion['reason'] as String? ?? '')
                                      .isNotEmpty)
                                    Text(
                                      suggestion['reason'] as String,
                                      style: const TextStyle(
                                        color: Colors.black54,
                                        fontSize: 12,
                                      ),
                                    ),
                                  Align(
                                    alignment: Alignment.centerRight,
                                    child: TextButton.icon(
                                      onPressed: busy
                                          ? null
                                          : () => addSuggestion(suggestion),
                                      icon: const Icon(Icons.add, size: 17),
                                      label: Text(
                                        widget.table == null
                                            ? 'Đặt cho bàn'
                                            : 'Thêm vào giỏ',
                                      ),
                                    ),
                                  ),
                                ],
                              ),
                            ),
                          ),
                        ],
                      ),
                    ),
                  );
                },
              ),
            ),
            SizedBox(
              height: 46,
              child: ListView(
                scrollDirection: Axis.horizontal,
                padding: const EdgeInsets.symmetric(horizontal: 12),
                children: [
                  for (final quick in const [
                    'Quán có bao nhiêu bàn đang phục vụ?',
                    'Bàn nào đang chờ thanh toán?',
                    'Gợi ý món ít cay',
                  ])
                    Padding(
                      padding: const EdgeInsets.only(right: 8),
                      child: ActionChip(
                        label: Text(quick),
                        onPressed: busy ? null : () => send(quick),
                      ),
                    ),
                ],
              ),
            ),
            Container(
              color: Colors.white,
              padding: const EdgeInsets.fromLTRB(12, 10, 12, 12),
              child: Row(
                children: [
                  Expanded(
                    child: TextField(
                      controller: input,
                      enabled: !busy,
                      maxLength: 400,
                      textInputAction: TextInputAction.send,
                      onSubmitted: (_) => send(),
                      decoration: const InputDecoration(
                        hintText: 'Ví dụ: Khách muốn món ít cay',
                        counterText: '',
                      ),
                    ),
                  ),
                  const SizedBox(width: 8),
                  IconButton.filled(
                    tooltip: 'Gửi câu hỏi',
                    onPressed: busy ? null : send,
                    icon: const Icon(Icons.send),
                  ),
                ],
              ),
            ),
          ],
        ),
      ),
    ),
  );
}

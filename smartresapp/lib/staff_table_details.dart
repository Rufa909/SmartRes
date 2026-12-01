import 'dart:async';

import 'package:flutter/material.dart';

import 'staff_api.dart';
import 'table_status.dart';

String _money(num value) =>
    '${value.toInt().toString().replaceAllMapped(RegExp(r'(\d)(?=(\d{3})+$)'), (m) => '${m[1]}.')} đ';
String _itemStatus(String status) => switch (status) {
  'preparing' => 'Chờ bếp',
  'cooking' => 'Đang nấu',
  'completed' => 'Chờ phục vụ',
  'served' => 'Đã phục vụ',
  _ => status,
};

class StaffTableDetails extends StatefulWidget {
  final StaffApi api;
  final Map<String, dynamic> table;
  final bool autoRefresh;
  final ValueChanged<Map<String, dynamic>> onSeat, onOrder, onPayment;
  final ValueChanged<Map<String, dynamic>>? onFinishVisit;
  const StaffTableDetails({
    super.key,
    required this.api,
    required this.table,
    required this.onSeat,
    required this.onOrder,
    required this.onPayment,
    this.onFinishVisit,
    this.autoRefresh = true,
  });
  @override
  State<StaffTableDetails> createState() => _StaffTableDetailsState();
}

class _StaffTableDetailsState extends State<StaffTableDetails> {
  late Map<String, dynamic> table;
  List<Map<String, dynamic>> items = [];
  Timer? timer;
  bool loading = true, refreshing = false;
  String? error;
  num subtotal = 0;

  @override
  void initState() {
    super.initState();
    table = widget.table;
    unawaited(refresh());
    if (widget.autoRefresh) {
      timer = Timer.periodic(const Duration(seconds: 5), (_) => refresh());
    }
  }

  @override
  void dispose() {
    timer?.cancel();
    super.dispose();
  }

  Future<void> refresh() async {
    if (refreshing) return;
    setState(() => refreshing = true);
    try {
      final data = await widget.api.tableDetails(widget.table['id'] as int);
      if (!mounted) return;
      setState(() {
        table = data['table'] as Map<String, dynamic>;
        items = (data['items'] as List).cast<Map<String, dynamic>>();
        subtotal = data['subtotalAmount'] as num;
        error = null;
      });
    } catch (e) {
      if (mounted) setState(() => error = e.toString());
    } finally {
      if (mounted) {
        setState(() {
          refreshing = false;
          loading = false;
        });
      }
    }
  }

  @override
  Widget build(BuildContext context) {
    final locked = loading || refreshing || error != null;
    final unpaid = items.any((item) => item['paymentStatus'] != 'paid');
    final canFinishVisit =
        items.isNotEmpty &&
        !unpaid &&
        items.every((item) => item['status'] == 'served');
    return LayoutBuilder(
      builder: (context, constraints) {
        final listMaxHeight = constraints.maxHeight.isFinite
            ? (constraints.maxHeight * .34).clamp(120.0, 320.0).toDouble()
            : 280.0;
        return Padding(
          padding: const EdgeInsets.fromLTRB(20, 0, 20, 16),
          child: Column(
            mainAxisSize: MainAxisSize.min,
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              Row(
                children: [
                  Expanded(
                    child: Text(
                      'Bàn ${table['code']}',
                      style: const TextStyle(
                        fontSize: 26,
                        fontWeight: FontWeight.w800,
                      ),
                    ),
                  ),
                  IconButton(
                    tooltip: 'Tải lại chi tiết bàn',
                    onPressed: refreshing ? null : refresh,
                    icon: const Icon(Icons.refresh),
                  ),
                  IconButton(
                    tooltip: 'Đóng chi tiết bàn',
                    onPressed: () => Navigator.pop(context),
                    icon: const Icon(Icons.close),
                  ),
                ],
              ),
              Text(
                '${tableStatus(table['status'] as String)} · ${table['area']} · ${table['guests']} khách',
              ),
              if (refreshing && !loading) const LinearProgressIndicator(),
              if (error != null)
                Padding(
                  padding: const EdgeInsets.symmetric(vertical: 8),
                  child: Column(
                    children: [
                      Text(error!, style: const TextStyle(color: Colors.red)),
                      if (items.isNotEmpty)
                        const Text('Dữ liệu bên dưới có thể đã cũ.'),
                      TextButton(
                        onPressed: refreshing ? null : refresh,
                        child: const Text('Thử lại'),
                      ),
                    ],
                  ),
                ),
              const SizedBox(height: 12),
              Text(
                'Món đã gọi (${items.fold<int>(0, (sum, item) => sum + (item['quantity'] as num).toInt())} phần)',
                style: const TextStyle(
                  fontSize: 19,
                  fontWeight: FontWeight.bold,
                ),
              ),
              const SizedBox(height: 8),
              ConstrainedBox(
                constraints: BoxConstraints(maxHeight: listMaxHeight),
                child: loading
                    ? const SizedBox(
                        height: 96,
                        child: Center(child: CircularProgressIndicator()),
                      )
                    : items.isEmpty
                    ? SizedBox(
                        height: 92,
                        child: Center(
                          child: Column(
                            mainAxisSize: MainAxisSize.min,
                            children: [
                              const Icon(
                                Icons.receipt_long_outlined,
                                color: Color(0xFF8B96A3),
                                size: 25,
                              ),
                              const SizedBox(height: 6),
                              Text(
                                error != null
                                    ? 'Chưa tải được danh sách món.'
                                    : table['status'] == 'available'
                                    ? 'Bàn trống, chưa có món đã gọi.'
                                    : 'Bàn chưa gọi món.',
                                style: const TextStyle(
                                  color: Color(0xFF68717D),
                                ),
                              ),
                            ],
                          ),
                        ),
                      )
                    : ListView.separated(
                        shrinkWrap: true,
                        physics: const ClampingScrollPhysics(),
                        itemCount: items.length,
                        separatorBuilder: (_, _) => const SizedBox(height: 10),
                        itemBuilder: (_, index) {
                          final item = items[index];
                          final note = (item['note'] as String? ?? '').trim();
                          final status = item['status'] as String;
                          final served = status == 'served';
                          return Container(
                            padding: const EdgeInsets.all(14),
                            decoration: BoxDecoration(
                              color: Colors.white,
                              borderRadius: BorderRadius.circular(16),
                              border: Border.all(
                                color: const Color(0xFFE3EAF0),
                              ),
                            ),
                            child: Column(
                              crossAxisAlignment: CrossAxisAlignment.start,
                              children: [
                                Row(
                                  crossAxisAlignment: CrossAxisAlignment.start,
                                  children: [
                                    Expanded(
                                      child: Text(
                                        item['name'] as String,
                                        style: const TextStyle(
                                          fontSize: 15,
                                          fontWeight: FontWeight.w700,
                                        ),
                                      ),
                                    ),
                                    const SizedBox(width: 12),
                                    Text(
                                      _money(item['lineTotal'] as num),
                                      style: const TextStyle(
                                        fontWeight: FontWeight.w800,
                                        color: Color(0xFF294E6C),
                                      ),
                                    ),
                                  ],
                                ),
                                const SizedBox(height: 4),
                                Text(
                                  '${item['quantity']} × ${_money(item['unitPrice'] as num)}',
                                  style: const TextStyle(
                                    fontSize: 12,
                                    color: Color(0xFF68717D),
                                  ),
                                ),
                                const SizedBox(height: 9),
                                Wrap(
                                  spacing: 8,
                                  runSpacing: 6,
                                  crossAxisAlignment: WrapCrossAlignment.center,
                                  children: [
                                    Container(
                                      padding: const EdgeInsets.symmetric(
                                        horizontal: 9,
                                        vertical: 5,
                                      ),
                                      decoration: BoxDecoration(
                                        color: served
                                            ? const Color(0xFFE7F4EF)
                                            : const Color(0xFFFFF4E5),
                                        borderRadius: BorderRadius.circular(
                                          999,
                                        ),
                                      ),
                                      child: Text(
                                        _itemStatus(status),
                                        style: TextStyle(
                                          fontSize: 11,
                                          fontWeight: FontWeight.w700,
                                          color: served
                                              ? const Color(0xFF176B5B)
                                              : const Color(0xFF8A5A14),
                                        ),
                                      ),
                                    ),
                                    if (item['paymentStatus'] == 'paid')
                                      const Text(
                                        'Đã thanh toán',
                                        style: TextStyle(
                                          fontSize: 11,
                                          color: Color(0xFF176B5B),
                                          fontWeight: FontWeight.w600,
                                        ),
                                      ),
                                  ],
                                ),
                                if (note.isNotEmpty) ...[
                                  const SizedBox(height: 8),
                                  Text(
                                    'Ghi chú: $note',
                                    style: const TextStyle(fontSize: 12),
                                  ),
                                ],
                                if ((item['customerNote'] as String? ?? '')
                                    .trim()
                                    .isNotEmpty) ...[
                                  const SizedBox(height: 4),
                                  Text(
                                    'Ghi chú đơn hàng: ${item['customerNote']}',
                                    style: const TextStyle(fontSize: 12),
                                  ),
                                ],
                                if (item['orderCode'] != null) ...[
                                  const SizedBox(height: 6),
                                  Text(
                                    'Đơn ${item['orderCode']}',
                                    style: const TextStyle(
                                      fontSize: 10,
                                      color: Color(0xFF929AA5),
                                    ),
                                  ),
                                ],
                              ],
                            ),
                          );
                        },
                      ),
              ),
              if (table['status'] != 'available' && items.isNotEmpty) ...[
                const SizedBox(height: 14),
                const Divider(height: 1),
                const SizedBox(height: 14),
                Container(
                  padding: const EdgeInsets.symmetric(
                    horizontal: 14,
                    vertical: 12,
                  ),
                  decoration: BoxDecoration(
                    color: const Color(0xFFEAF2F8),
                    borderRadius: BorderRadius.circular(16),
                  ),
                  child: Row(
                    children: [
                      const Expanded(
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            Text(
                              'Cần thanh toán',
                              style: TextStyle(
                                color: Color(0xFF294E6C),
                                fontWeight: FontWeight.w700,
                              ),
                            ),
                            SizedBox(height: 3),
                            Text(
                              'Chưa trừ giảm giá hóa đơn',
                              style: TextStyle(
                                fontSize: 11,
                                color: Color(0xFF68717D),
                              ),
                            ),
                          ],
                        ),
                      ),
                      const SizedBox(width: 8),
                      Text(
                        _money(subtotal),
                        style: const TextStyle(
                          fontSize: 20,
                          fontWeight: FontWeight.w800,
                          color: Color(0xFF294E6C),
                        ),
                      ),
                    ],
                  ),
                ),
              ],
              const SizedBox(height: 14),
              if (table['status'] == 'available')
                FilledButton.icon(
                  onPressed: locked ? null : () => widget.onSeat(table),
                  icon: const Icon(Icons.group_add),
                  label: const Text('Nhận bàn'),
                  style: FilledButton.styleFrom(
                    minimumSize: const Size.fromHeight(52),
                  ),
                ),
              if (table['status'] == 'dining') ...[
                FilledButton.icon(
                  onPressed: locked ? null : () => widget.onOrder(table),
                  icon: const Icon(Icons.add),
                  label: const Text('Gọi thêm món'),
                  style: FilledButton.styleFrom(
                    minimumSize: const Size.fromHeight(52),
                  ),
                ),
                Padding(
                  padding: const EdgeInsets.only(top: 14),
                  child: OutlinedButton.icon(
                    onPressed: locked || !unpaid
                        ? null
                        : () => widget.onPayment(table),
                    icon: const Icon(Icons.payments_outlined),
                    label: const Text('Yêu cầu thanh toán'),
                    style: OutlinedButton.styleFrom(
                      minimumSize: const Size.fromHeight(50),
                    ),
                  ),
                ),
                if (canFinishVisit && widget.onFinishVisit != null)
                  Padding(
                    padding: const EdgeInsets.only(top: 14),
                    child: OutlinedButton(
                      onPressed: locked
                          ? null
                          : () => widget.onFinishVisit!(table),
                      style: OutlinedButton.styleFrom(
                        minimumSize: const Size.fromHeight(50),
                      ),
                      child: const Text('Kết thúc lượt'),
                    ),
                  ),
              ],
              if (table['status'] == 'waiting_payment')
                Container(
                  padding: const EdgeInsets.all(12),
                  decoration: BoxDecoration(
                    color: const Color(0xFFFFF4E5),
                    borderRadius: BorderRadius.circular(12),
                  ),
                  child: const Text(
                    'Bàn đang chờ thu ngân thanh toán.',
                    style: TextStyle(
                      color: Color(0xFF8A5A14),
                      fontWeight: FontWeight.w600,
                    ),
                  ),
                ),
            ],
          ),
        );
      },
    );
  }
}

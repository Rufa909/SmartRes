import 'package:flutter/material.dart';

import 'invoice_dialog.dart';
import 'invoice_document.dart';
import 'staff_api.dart';

class CashierHistoryPage extends StatefulWidget {
  final StaffApi api;
  final bool discountedOnly;
  const CashierHistoryPage({
    super.key,
    required this.api,
    this.discountedOnly = false,
  });
  @override
  State<CashierHistoryPage> createState() => _CashierHistoryPageState();
}

class _CashierHistoryPageState extends State<CashierHistoryPage> {
  final search = TextEditingController();
  List<Map<String, dynamic>> receipts = [];
  int offset = 0, total = 0;
  bool loading = true;
  String? error;
  int? opening;
  @override
  void initState() {
    super.initState();
    load();
  }

  @override
  void dispose() {
    search.dispose();
    super.dispose();
  }

  Future<void> load({int pageOffset = 0}) async {
    setState(() {
      loading = true;
      error = null;
    });
    try {
      final data = await widget.api.invoiceHistory(
        query: search.text.trim(),
        offset: pageOffset,
        discountedOnly: widget.discountedOnly,
      );
      if (!mounted) return;
      setState(() {
        receipts = (data['invoices'] as List).cast<Map<String, dynamic>>();
        total = (data['total'] as num).toInt();
        offset = pageOffset;
      });
    } catch (e) {
      if (mounted) setState(() => error = e.toString());
    } finally {
      if (mounted) setState(() => loading = false);
    }
  }

  Future<void> open(Map<String, dynamic> receipt) async {
    if (opening != null) return;
    setState(() => opening = receipt['historyId'] as int);
    try {
      final invoice = await widget.api.savedInvoice(
        receipt['historyId'] as int,
      );
      if (!mounted) return;
      setState(() => opening = null);
      await showDialog<void>(
        context: context,
        builder: (_) => InvoiceDialog(
          api: widget.api,
          tableId: invoice['tableId'] as int,
          receipt: invoice,
          onPaid: (_) {},
        ),
      );
    } catch (e) {
      if (mounted) {
        ScaffoldMessenger.of(context)
            .showSnackBar(SnackBar(content: Text(e.toString())));
      }
    } finally {
      if (mounted) setState(() => opening = null);
    }
  }

  @override
  Widget build(BuildContext context) => Scaffold(
    appBar: AppBar(
      title: Text(
        widget.discountedOnly ? 'Các đơn đã áp dụng' : 'Lịch sử thanh toán',
      ),
      actions: [
        IconButton(
          tooltip: 'Tải lại lịch sử',
          onPressed: loading ? null : () => load(pageOffset: offset),
          icon: const Icon(Icons.refresh),
        ),
      ],
    ),
    body: Column(
      children: [
        if (widget.discountedOnly)
          const Padding(
            padding: EdgeInsets.fromLTRB(16, 16, 16, 0),
            child: Text(
              'Hóa đơn đã thanh toán có giảm giá, voucher hoặc khuyến mãi.',
            ),
          ),
        Padding(
          padding: const EdgeInsets.all(16),
          child: TextField(
            controller: search,
            enabled: !loading,
            decoration: InputDecoration(
              hintText: 'Tìm mã hóa đơn hoặc bàn',
              prefixIcon: const Icon(Icons.search),
              suffixIcon: IconButton(
                tooltip: 'Tìm lịch sử',
                onPressed: loading ? null : () => load(),
                icon: const Icon(Icons.arrow_forward),
              ),
            ),
            onSubmitted: (_) => load(),
          ),
        ),
        if (!loading && error == null)
          Padding(
            padding: const EdgeInsets.fromLTRB(16, 0, 16, 12),
            child: Row(
              children: [
                const Icon(
                  Icons.receipt_long_outlined,
                  size: 17,
                  color: Color(0xFF68717D),
                ),
                const SizedBox(width: 7),
                Text(
                  '$total hóa đơn',
                  style: const TextStyle(fontWeight: FontWeight.w700),
                ),
                const Spacer(),
                const Text(
                  '30 hóa đơn mỗi trang',
                  style: TextStyle(fontSize: 11, color: Color(0xFF68717D)),
                ),
              ],
            ),
          ),
        if (error != null)
          Padding(
            padding: const EdgeInsets.all(16),
            child: Column(
              children: [
                Text(error!, style: const TextStyle(color: Colors.red)),
                TextButton(
                  onPressed: () => load(pageOffset: offset),
                  child: const Text('Thử lại'),
                ),
              ],
            ),
          ),
        Expanded(
          child: loading
              ? const Center(child: CircularProgressIndicator())
              : error != null
              ? const SizedBox.shrink()
              : receipts.isEmpty
              ? ListView(
                  physics: const AlwaysScrollableScrollPhysics(),
                  children: [
                    const SizedBox(height: 72),
                    Center(
                      child: Icon(
                        Icons.receipt_long_outlined,
                        size: 52,
                        color: Theme.of(context).colorScheme.primary,
                      ),
                    ),
                    const SizedBox(height: 12),
                    const Center(
                      child: Text(
                        'Không có hóa đơn phù hợp',
                        style: TextStyle(fontWeight: FontWeight.w700),
                      ),
                    ),
                    const SizedBox(height: 5),
                    const Center(
                      child: Text(
                        'Thử mã hóa đơn hoặc mã bàn khác.',
                        style: TextStyle(
                          fontSize: 12,
                          color: Color(0xFF68717D),
                        ),
                      ),
                    ),
                  ],
                )
              : RefreshIndicator(
                  onRefresh: () => load(pageOffset: offset),
                  child: ListView.builder(
                    physics: const AlwaysScrollableScrollPhysics(),
                    padding: const EdgeInsets.symmetric(horizontal: 16),
                    itemCount: receipts.length,
                    itemBuilder: (_, index) {
                      final receipt = receipts[index];
                      final promotion = receipt['promotionName'] != null
                          ? receipt['promotionName'] as String
                          : receipt['discountCode'] != null
                          ? receipt['discountCode'] as String
                          : receipt['voucherCode'] as String?;
                      return Card(
                        margin: const EdgeInsets.only(bottom: 10),
                        child: InkWell(
                          borderRadius: BorderRadius.circular(20),
                          onTap: opening != null ? null : () => open(receipt),
                          child: Padding(
                            padding: const EdgeInsets.all(16),
                            child: Column(
                              crossAxisAlignment: CrossAxisAlignment.start,
                              children: [
                                Row(
                                  crossAxisAlignment: CrossAxisAlignment.start,
                                  children: [
                                    Expanded(
                                      child: Column(
                                        crossAxisAlignment:
                                            CrossAxisAlignment.start,
                                        children: [
                                          Text(
                                            receipt['invoiceCode'] as String,
                                            style: const TextStyle(
                                              fontWeight: FontWeight.w800,
                                              fontSize: 15,
                                            ),
                                          ),
                                          const SizedBox(height: 4),
                                          Text(
                                            'Bàn ${receipt['tableCode']} · ${invoiceDate(receipt['paidAt'])}',
                                            style: const TextStyle(
                                              fontSize: 12,
                                              color: Color(0xFF68717D),
                                            ),
                                          ),
                                        ],
                                      ),
                                    ),
                                    const SizedBox(width: 10),
                                    if (opening == receipt['historyId'])
                                      const SizedBox(
                                        width: 22,
                                        height: 22,
                                        child: CircularProgressIndicator(
                                          strokeWidth: 2,
                                        ),
                                      )
                                    else
                                      Text(
                                        invoiceMoney(
                                          receipt['totalAmount'] as num,
                                        ),
                                        style: const TextStyle(
                                          fontSize: 16,
                                          fontWeight: FontWeight.w800,
                                          color: Color(0xFF294E6C),
                                        ),
                                      ),
                                  ],
                                ),
                                const SizedBox(height: 12),
                                Wrap(
                                  spacing: 8,
                                  runSpacing: 6,
                                  crossAxisAlignment: WrapCrossAlignment.center,
                                  children: [
                                    Container(
                                      padding: const EdgeInsets.symmetric(
                                        horizontal: 10,
                                        vertical: 6,
                                      ),
                                      decoration: BoxDecoration(
                                        color: const Color(0xFFE6F0F8),
                                        borderRadius: BorderRadius.circular(
                                          999,
                                        ),
                                      ),
                                      child: Text(
                                        paymentMethods[receipt['paymentMethod']] ??
                                            'Không ghi nhận',
                                        style: const TextStyle(
                                          color: Color(0xFF294E6C),
                                          fontSize: 11,
                                          fontWeight: FontWeight.w700,
                                        ),
                                      ),
                                    ),
                                    if (widget.discountedOnly) ...[
                                      Text(
                                        'Đã giảm ${invoiceMoney((receipt['discountAmount'] as num?) ?? 0)}',
                                        style: const TextStyle(
                                          fontSize: 12,
                                          color: Color(0xFF176B5B),
                                          fontWeight: FontWeight.w600,
                                        ),
                                      ),
                                      if (promotion != null)
                                        Text(
                                          promotion,
                                          style: const TextStyle(
                                            fontSize: 12,
                                            color: Color(0xFF68717D),
                                          ),
                                        ),
                                    ],
                                  ],
                                ),
                              ],
                            ),
                          ),
                        ),
                      );
                    },
                  ),
                ),
        ),
        if (!loading && error == null)
          Padding(
            padding: const EdgeInsets.all(12),
            child: Row(
              mainAxisAlignment: MainAxisAlignment.spaceBetween,
              children: [
                IconButton(
                  tooltip: 'Trang trước',
                  onPressed: offset == 0
                      ? null
                      : () => load(pageOffset: offset - 30),
                  icon: const Icon(Icons.chevron_left),
                ),
                Text(
                  total == 0
                      ? '0 hóa đơn'
                      : '${offset + 1}–${offset + receipts.length} / $total hóa đơn',
                ),
                IconButton(
                  tooltip: 'Trang sau',
                  onPressed: offset + receipts.length >= total
                      ? null
                      : () => load(pageOffset: offset + 30),
                  icon: const Icon(Icons.chevron_right),
                ),
              ],
            ),
          ),
      ],
    ),
  );
}

from django.contrib import admin

from .models import Activity, Expense, ExpenseItem, ExpenseSplit, Member, Payment, Receipt, Trip


class MemberInline(admin.TabularInline):
    model = Member
    extra = 0
    autocomplete_fields = ["user"]


@admin.register(Trip)
class TripAdmin(admin.ModelAdmin):
    list_display = ("name", "created_by", "currency", "created_at")
    search_fields = ("name",)
    inlines = [MemberInline]


class SplitInline(admin.TabularInline):
    model = ExpenseSplit
    extra = 0


class ItemInline(admin.TabularInline):
    model = ExpenseItem
    extra = 0


@admin.register(Expense)
class ExpenseAdmin(admin.ModelAdmin):
    list_display = ("description", "trip", "paid_by", "amount_paise", "split_mode", "date")
    list_filter = ("split_mode",)
    search_fields = ("description", "trip__name")
    inlines = [SplitInline, ItemInline]


@admin.register(Payment)
class PaymentAdmin(admin.ModelAdmin):
    list_display = ("trip", "from_member", "to_member", "amount_paise", "created_at")


@admin.register(Receipt)
class ReceiptAdmin(admin.ModelAdmin):
    list_display = ("id", "trip", "status", "parser", "created_at")
    list_filter = ("status", "parser")


@admin.register(Activity)
class ActivityAdmin(admin.ModelAdmin):
    list_display = ("trip", "verb", "message", "created_at")
    list_filter = ("verb",)
